
const path = require("path");
require("dotenv").config();

const crypto = require("crypto");
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const mongoose = require("mongoose");
const Report = require("./models/Report");
const Ban = require("./models/Ban");

console.log("REPORT SCHEMA CHECK:", {
    reportedUserId: !!Report.schema.path("reportedUserId"),
    reportedByUserId: !!Report.schema.path("reportedByUserId")
});

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// Admin authentication
const ADMIN_COOKIE = "sc_admin_session";

function safeCompare(a, b) {
    const first = Buffer.from(String(a));
    const second = Buffer.from(String(b));

    return first.length === second.length &&
        crypto.timingSafeEqual(first, second);
}

function createAdminToken() {
    const payload = Buffer.from(JSON.stringify({
        expiresAt: Date.now() + 8 * 60 * 60 * 1000
    })).toString("base64url");

    const signature = crypto
        .createHmac("sha256", process.env.ADMIN_SESSION_SECRET)
        .update(payload)
        .digest("base64url");

    return payload + "." + signature;
}

function verifyAdminToken(token) {
    if (!token || !process.env.ADMIN_SESSION_SECRET) return false;

    const parts = token.split(".");
    if (parts.length !== 2) return false;

    const expected = crypto
        .createHmac("sha256", process.env.ADMIN_SESSION_SECRET)
        .update(parts[0])
        .digest("base64url");

    if (!safeCompare(parts[1], expected)) return false;

    try {
        const payload = JSON.parse(
            Buffer.from(parts[0], "base64url").toString()
        );

        return payload.expiresAt > Date.now();
    } catch {
        return false;
    }
}

function requireAdmin(req, res, next) {
    const cookies = req.headers.cookie || "";

    const sessionCookie = cookies
        .split(";")
        .map(item => item.trim())
        .find(item => item.startsWith(ADMIN_COOKIE + "="));

    const token = sessionCookie
        ? decodeURIComponent(sessionCookie.slice(ADMIN_COOKIE.length + 1))
        : "";

    if (!verifyAdminToken(token)) {
        return res.status(401).json({
            error: "Admin login required."
        });
    }

    next();
}

// Admin Login
app.post("/api/admin/login", (req, res) => {
    if (!process.env.ADMIN_PASSWORD ||
        !process.env.ADMIN_SESSION_SECRET) {
        return res.status(500).json({
            error: "Admin security settings are missing."
        });
    }

    if (!safeCompare(req.body.password || "", process.env.ADMIN_PASSWORD)) {
        return res.status(401).json({
            error: "Invalid admin password."
        });
    }

    const token = createAdminToken();
    const secure = process.env.NODE_ENV === "production";

    res.setHeader("Set-Cookie",
        `${ADMIN_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=28800${secure ? "; Secure" : ""}`
    );

    res.json({ success: true });
});

// Admin Logout
app.post("/api/admin/logout", (req, res) => {
    const secure = process.env.NODE_ENV === "production";

    res.setHeader("Set-Cookie",
        `${ADMIN_COOKIE}=; HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=0${secure ? "; Secure" : ""}`
    );

    res.json({ success: true });
});

// Protected Admin Reports API
app.get("/api/admin/reports", requireAdmin, async (req, res) => {
    try {
        const reports = await Report.find()
            .sort({ createdAt: -1 })
            .limit(100)
            .select("reportedUser reportedBy reportedUserId reportedByUserId reason createdAt status reviewedAt")
            .lean();

        res.setHeader("Cache-Control", "no-store");

        res.json({
            success: true,
            totalReports: reports.length,
            reports: reports
        });

    } catch (error) {
        console.error("Admin reports error:", error.message);

        res.status(500).json({
            error: "Could not load reports."
        });
    }
});

// Update Report Status API
app.patch("/api/admin/reports/:id", requireAdmin, async (req, res) => {
    try {
        const { status } = req.body;

        if (!["Pending", "Reviewed"].includes(status)) {
            return res.status(400).json({
                error: "Invalid report status."
            });
        }

        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({
                error: "Invalid report ID."
            });
        }

        const report = await Report.findByIdAndUpdate(
            req.params.id,
            {
                status,
                reviewedAt: status === "Reviewed" ? new Date() : null
            },
            { new: true, runValidators: true }
        );

        if (!report) {
            return res.status(404).json({
                error: "Report not found."
            });
        }

        res.json({
            success: true,
            report
        });

    } catch (error) {
        console.error("Update report error:", error.message);

        res.status(500).json({
            error: "Could not update report."
        });
    }
});

// NEW: Delete a reviewed report
app.delete("/api/admin/reports/:id", requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                error: "Invalid report ID."
            });
        }

        const report = await Report.findById(id);

        if (!report) {
            return res.status(404).json({
                error: "Report not found."
            });
        }

        if (report.status !== "Reviewed") {
            return res.status(400).json({
                error: "Only reviewed reports can be deleted."
            });
        }

        await Report.findByIdAndDelete(id);

        res.json({
            success: true,
            message: "Report deleted successfully."
        });

    } catch (error) {
        console.error("Delete report error:", error.message);

        res.status(500).json({
            error: "Could not delete report."
        });
    }
});

// Get all banned users
app.get("/api/admin/bans", requireAdmin, async (req, res) => {
    try {
        const bans = await Ban.find()
            .sort({ bannedAt: -1 })
            .limit(100)
            .lean();

        res.setHeader("Cache-Control", "no-store");

        res.json({
            success: true,
            totalBans: bans.length,
            bans
        });

    } catch (error) {
        console.error("Load bans error:", error.message);
        res.status(500).json({
            error: "Could not load banned users."
        });
    }
});

// Ban a user
app.post("/api/admin/bans", requireAdmin, async (req, res) => {
    try {
        const { userId, reason } = req.body;

        if (
            typeof userId !== "string" ||
            !/^[0-9a-f-]{36}$/i.test(userId)
        ) {
            return res.status(400).json({
                error: "Invalid user ID."
            });
        }

        const banReason =
            typeof reason === "string" && reason.trim()
                ? reason.trim().slice(0, 200)
                : "Violation of community rules";

        const ban = await Ban.findOneAndUpdate(
            { userId },
            {
                $set: {
                    reason: banReason,
                    bannedBy: "Admin",
                    bannedAt: new Date()
                }
            },
            {
                upsert: true,
                new: true,
                runValidators: true
            }
        );

        // Disconnect this user's active connections
        for (const connectedSocket of io.sockets.sockets.values()) {
            if (connectedSocket.data.userId === userId) {
                connectedSocket.emit("banned", {
                    reason: banReason
                });

                removeFromChat(connectedSocket);
                connectedSocket.disconnect(true);
            }
        }

        res.json({
            success: true,
            message: "User banned successfully.",
            ban
        });

    } catch (error) {
        console.error("Ban user error:", error.message);
        res.status(500).json({
            error: "Could not ban user."
        });
    }
});

// Unban a user
app.delete("/api/admin/bans/:userId", requireAdmin, async (req, res) => {
    try {
        const { userId } = req.params;

        if (!/^[0-9a-f-]{36}$/i.test(userId)) {
            return res.status(400).json({
                error: "Invalid user ID."
            });
        }

        const ban = await Ban.findOneAndDelete({ userId });

        if (!ban) {
            return res.status(404).json({
                error: "Ban record not found."
            });
        }

        res.json({
            success: true,
            message: "User unbanned successfully."
        });

    } catch (error) {
        console.error("Unban user error:", error.message);
        res.status(500).json({
            error: "Could not unban user."
        });
    }
});

let waitingUsers = [];

// Temporary block list
const blockedUsers = new Map();

function isBlocked(userA, userB) {
    return (
        blockedUsers.get(userA.id)?.has(userB.id) ||
        blockedUsers.get(userB.id)?.has(userA.id)
    );
}

function removeFromWaiting(socket) {
    waitingUsers = waitingUsers.filter(
        user => user.id !== socket.id
    );
}

function removeFromChat(socket) {
    removeFromWaiting(socket);

    const partnerId = socket.data.partnerId;
    const room = socket.data.room;

    if (partnerId) {
        const partner = io.sockets.sockets.get(partnerId);

        if (partner) {
            if (room) partner.leave(room);

            partner.data.partnerId = null;
            partner.data.room = null;

            partner.emit("partner left");
        }
    }

    if (room) socket.leave(room);

    socket.data.partnerId = null;
    socket.data.room = null;
}

// Find a stranger
function findPartner(socket) {
    removeFromWaiting(socket);

    while (waitingUsers.length > 0) {
        const partner = waitingUsers.shift();

        if (!partner.connected || partner.id === socket.id) {
            continue;
        }

        if (isBlocked(socket, partner)) {
            waitingUsers.push(partner);
            continue;
        }

        const room = "room-" + socket.id + "-" + partner.id;

        socket.join(room);
        partner.join(room);

        socket.data.partnerId = partner.id;
        partner.data.partnerId = socket.id;

        socket.data.room = room;
        partner.data.room = room;

        socket.emit("matched", { partnerId: partner.id });
        partner.emit("matched", { partnerId: socket.id });

        console.log("Two users matched!");
        return;
    }

    waitingUsers.push(socket);
    socket.emit("waiting");

    console.log("User waiting:", socket.id);
}

io.on("connection", async (socket) => {
    console.log("User connected:", socket.id);

    // Check whether this browser is banned
    const userId = socket.handshake.auth?.userId;

    if (
        typeof userId !== "string" ||
        !/^[0-9a-f-]{36}$/i.test(userId)
    ) {
        socket.disconnect(true);
        return;
    }

    try {
        const existingBan = await Ban.findOne({ userId }).lean();

        if (existingBan) {
            socket.emit("banned", {
                reason: existingBan.reason
            });

            socket.disconnect(true);
            return;
        }

        socket.data.userId = userId;

    } catch (error) {
        console.error("Ban check error:", error.message);
        socket.disconnect(true);
        return;
    }

    // Start Chat
    socket.on("start chat", () => {
        findPartner(socket);
    });

    // Next Stranger
    socket.on("next stranger", () => {
        removeFromChat(socket);
        findPartner(socket);
    });

    // End Video Call - Keep Text Chat Connected
    socket.on("end-call", () => {
        const partnerId = socket.data.partnerId;

        if (partnerId) {
            io.to(partnerId).emit("call-ended");
        }

        socket.emit("call-ended");
    });

    // Text Chat
    socket.on("chat message", (message) => {
        if (typeof message !== "string" || !message.trim()) return;

        const room = socket.data.room;

        if (room) {
            io.to(room).emit("chat message", {
                text: message.trim().slice(0, 1000),
                senderId: socket.id
            });
        }
    });

    // WebRTC signaling
    socket.on("webrtc-offer", (offer) => {
        if (socket.data.partnerId) {
            io.to(socket.data.partnerId).emit("webrtc-offer", offer);
        }
    });

    socket.on("webrtc-answer", (answer) => {
        if (socket.data.partnerId) {
            io.to(socket.data.partnerId).emit("webrtc-answer", answer);
        }
    });

    socket.on("webrtc-ice-candidate", (candidate) => {
        if (socket.data.partnerId) {
            io.to(socket.data.partnerId).emit(
                "webrtc-ice-candidate",
                candidate
            );
        }
    });

    // Report User - Save stable browser IDs to MongoDB
    socket.on("report-user", async (reason) => {
        const partnerId = socket.data.partnerId;

        if (!partnerId) return;

        if (typeof reason !== "string" || !reason.trim()) {
            socket.emit("report-error", "Please select a reason.");
            return;
        }

        try {
            const partnerSocket = io.sockets.sockets.get(partnerId);

            if (!partnerSocket?.data?.userId || !socket.data.userId) {
                socket.emit("report-error", "User identification failed.");
                return;
            }

            console.log("REPORT IDS:", {
                reporter: socket.data.userId,
                reported: partnerSocket.data.userId
            });

            const newReport = new Report({
                reportedUser: partnerId,
                reportedBy: socket.id,
                reportedUserId: partnerSocket.data.userId,
                reportedByUserId: socket.data.userId,
                reason: reason.trim().slice(0, 200)
            });

            await newReport.save();

            console.log("SAVED REPORT:", newReport.toObject());
            console.log("Report saved to MongoDB!");
            socket.emit("report-success");

        } catch (error) {
            console.error("Report saving error:", error.message);

            socket.emit(
                "report-error",
                "Could not save report. Please try again."
            );
        }
    });

    // Block User
    socket.on("block-user", () => {
        const partnerId = socket.data.partnerId;

        if (!partnerId) {
            socket.emit("block-error", "No stranger connected.");
            return;
        }

        if (!blockedUsers.has(socket.id)) {
            blockedUsers.set(socket.id, new Set());
        }

        blockedUsers.get(socket.id).add(partnerId);

        console.log("USER BLOCKED:", {
            blockedUser: partnerId,
            blockedBy: socket.id,
            date: new Date().toISOString()
        });

        removeFromChat(socket);
        socket.emit("block-success");
    });

    // Disconnect
    socket.on("disconnect", () => {
        removeFromChat(socket);

        blockedUsers.delete(socket.id);

        for (const blockedSet of blockedUsers.values()) {
            blockedSet.delete(socket.id);
        }

        console.log("User disconnected:", socket.id);
    });
});

// Connect MongoDB, then start server
async function startServer() {
    try {
        if (!process.env.MONGO_URI) {
            throw new Error("MONGO_URI is missing in .env file.");
        }

        await mongoose.connect(process.env.MONGO_URI, {
            serverSelectionTimeoutMS: 10000
        });

        console.log("MongoDB Connected Successfully!");

        const PORT = process.env.PORT || 3000;

        server.listen(PORT, "0.0.0.0", () => {
            console.log(
                `StrangerConnect server running at http://localhost:${PORT}`
            );
        });

    } catch (error) {
        console.error("Server Startup Error:", error.message);
        process.exit(1);
    }
}

startServer();
