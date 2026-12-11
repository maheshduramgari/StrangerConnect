
console.log("StrangerConnect loaded!");


// Create a unique ID for this browser
let userId = localStorage.getItem("sc_user_id");

if (!userId) {
    userId = crypto.randomUUID();
    localStorage.setItem("sc_user_id", userId);
}

// Connect to StrangerConnect server
const socket = io({
    auth: {
        userId: userId
    }
});
// Show message when admin bans this user
socket.on("banned", (data) => {
    alert(
        "🚫 You are banned from StrangerConnect.\nReason: " +
        (data?.reason || "Violation of community rules")
    );
});

const startBtn = document.getElementById("startBtn");
const nextBtn = document.getElementById("nextBtn");
const status = document.getElementById("status");

const messageInput = document.getElementById("messageInput");
const sendBtn = document.getElementById("sendBtn");
const messages = document.getElementById("messages");

const localVideo = document.getElementById("localVideo");
const remoteVideo = document.getElementById("remoteVideo");

const cameraBtn = document.getElementById("cameraBtn");
const micBtn = document.getElementById("micBtn");
const endCallBtn = document.getElementById("endCallBtn");
const reportBtn = document.getElementById("reportBtn");
const blockBtn = document.getElementById("blockBtn");

let isMatched = false;
let partnerId = null;
let localStream = null;
let peerConnection = null;
let pendingOffer = null;
let pendingCandidates = [];

const rtcConfig = {
    iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun.cloudflare.com:3478" }
    ],
    iceCandidatePoolSize: 10
};

// Check which user creates the offer
function isInitiator() {
    return partnerId && socket.id < partnerId;
}

// Start Chat
startBtn.addEventListener("click", function () {
    messages.innerHTML = "";
    status.textContent = "Searching for a stranger...";
    startBtn.disabled = true;
    nextBtn.disabled = false;

    socket.emit("start chat");
});

// Waiting
socket.on("waiting", function () {
    status.textContent = "Waiting for another person...";
});

// Matched
socket.on("matched", async function (data) {
    isMatched = true;
    partnerId = data.partnerId;

    status.textContent = "Connected! Turn your camera ON.";

    console.log("Matched with:", partnerId);

    if (localStream && isInitiator()) {
        await startVideoCall();
    }
});

// Start Camera
async function startCamera() {
    try {
        if (!localStream) {
            localStream = await navigator.mediaDevices.getUserMedia({
                video: true,
                audio: true
            });

            localVideo.srcObject = localStream;
            await localVideo.play();

            cameraBtn.textContent = "Camera ON";
            micBtn.textContent = "Mic ON";

            console.log("Local camera started.");
        }

        if (pendingOffer) {
            const offer = pendingOffer;
            pendingOffer = null;
            await handleOffer(offer);
        } else if (isMatched && isInitiator()) {
            await startVideoCall();
        }

    } catch (error) {
        console.error("Camera error:", error);
        status.textContent = "Camera error: " + error.message;
        alert("Camera access failed: " + error.message);
    }
}

// Camera Button
cameraBtn.addEventListener("click", async function () {
    if (!localStream) {
        await startCamera();
        return;
    }

    const track = localStream.getVideoTracks()[0];

    if (track) {
        track.enabled = !track.enabled;

        cameraBtn.textContent =
            track.enabled ? "Camera ON" : "Camera OFF";
    }
});

// Microphone Button
micBtn.addEventListener("click", function () {
    if (!localStream) {
        alert("First turn your camera ON.");
        return;
    }

    const audioTracks = localStream.getAudioTracks();

    if (audioTracks.length === 0) {
        alert("Microphone track not found.");
        return;
    }

    audioTracks.forEach(track => {
        track.enabled = !track.enabled;
        console.log("Microphone enabled:", track.enabled);
    });

    micBtn.textContent =
        audioTracks[0].enabled ? "Mic ON" : "Mic OFF";
});
// Create WebRTC connection
function createPeerConnection() {
    if (peerConnection) {
        return peerConnection;
    }

    console.log("Creating WebRTC connection...");

    const pc = new RTCPeerConnection(rtcConfig);
    peerConnection = pc;

    if (localStream) {
        localStream.getTracks().forEach(track => {
            pc.addTrack(track, localStream);
        });
    }

    // Receive stranger video/audio
    pc.ontrack = async function (event) {
        console.log("Remote track received:", event.track.kind);

        if (event.streams && event.streams[0]) {
            remoteVideo.srcObject = event.streams[0];
        } else {
            if (!remoteVideo.srcObject) {
                remoteVideo.srcObject = new MediaStream();
            }

            remoteVideo.srcObject.addTrack(event.track);
        }

        try {
            await remoteVideo.play();
        } catch (error) {
            console.warn("Remote video autoplay blocked:", error);
            status.textContent = "Click the remote video to play.";
        }
    };

    // Send ICE candidates
    pc.onicecandidate = function (event) {
        if (event.candidate && partnerId) {
            console.log("Sending ICE candidate");

            socket.emit(
                "webrtc-ice-candidate",
                event.candidate
            );
        }
    };

    // ICE connection state
    pc.oniceconnectionstatechange = function () {
        console.log(
            "ICE state:",
            pc.iceConnectionState
        );

        if (pc.iceConnectionState === "connected" ||
            pc.iceConnectionState === "completed") {
            status.textContent = "Video connected! Enjoy chatting.";
        }

        if (pc.iceConnectionState === "checking") {
            status.textContent = "Connecting video...";
        }

        if (pc.iceConnectionState === "failed") {
            status.textContent =
                "ICE failed. A TURN server may be required.";
        }

        if (pc.iceConnectionState === "disconnected") {
            status.textContent = "Video connection interrupted.";
        }
    };

    // Overall connection state
    pc.onconnectionstatechange = function () {
        console.log(
            "WebRTC connection:",
            pc.connectionState
        );

        if (pc.connectionState === "connected") {
            status.textContent = "Video connected!";
        }

        if (pc.connectionState === "failed") {
            status.textContent = "Video connection failed.";
            console.error("WebRTC connection failed.");
        }

        if (pc.connectionState === "disconnected") {
            status.textContent = "Video disconnected.";
        }
    };

    pc.onicecandidateerror = function (event) {
        console.error("ICE candidate error:", event);
    };

    return pc;
}

// Create and send video offer
async function startVideoCall() {
    if (!isMatched || !partnerId || !localStream) return;
    if (!isInitiator()) return;

    try {
        const pc = createPeerConnection();

        if (pc.signalingState !== "stable") {
            console.log("Signaling state:", pc.signalingState);
            return;
        }

        const offer = await pc.createOffer();

        await pc.setLocalDescription(offer);

        console.log("Sending WebRTC offer.");

        socket.emit("webrtc-offer", offer);

    } catch (error) {
        console.error("Offer error:", error);
        status.textContent = "Offer error: " + error.message;
    }
}

// Receive and process offer
async function handleOffer(offer) {
    if (!localStream) {
        pendingOffer = offer;

        status.textContent =
            "Stranger is ready! Turn Camera ON to accept video.";

        return;
    }

    try {
        const pc = createPeerConnection();

        await pc.setRemoteDescription(
            new RTCSessionDescription(offer)
        );

        await flushCandidates();

        const answer = await pc.createAnswer();

        await pc.setLocalDescription(answer);

        console.log("Sending WebRTC answer.");

        socket.emit("webrtc-answer", answer);

    } catch (error) {
        console.error("Offer handling error:", error);
        status.textContent = "Answer error: " + error.message;
    }
}

// Receive offer
socket.on("webrtc-offer", async function (offer) {
    console.log("WebRTC offer received.");

    await handleOffer(offer);
});

// Receive answer
socket.on("webrtc-answer", async function (answer) {
    try {
        if (!peerConnection) {
            console.error("Answer received without peer connection.");
            return;
        }

        await peerConnection.setRemoteDescription(
            new RTCSessionDescription(answer)
        );

        await flushCandidates();

        console.log("Remote answer accepted.");

    } catch (error) {
        console.error("Answer receiving error:", error);
    }
});

// Receive ICE candidates
socket.on("webrtc-ice-candidate", async function (candidate) {
    try {
        if (!peerConnection || !peerConnection.remoteDescription) {
            pendingCandidates.push(candidate);
            console.log("ICE candidate queued.");
            return;
        }

        await peerConnection.addIceCandidate(
            new RTCIceCandidate(candidate)
        );

        console.log("ICE candidate added.");

    } catch (error) {
        console.error("ICE candidate error:", error);
    }
});

// Process queued ICE candidates
async function flushCandidates() {
    if (!peerConnection || !peerConnection.remoteDescription) {
        return;
    }

    while (pendingCandidates.length > 0) {
        const candidate = pendingCandidates.shift();

        try {
            await peerConnection.addIceCandidate(
                new RTCIceCandidate(candidate)
            );

            console.log("Queued ICE candidate added.");

        } catch (error) {
            console.error("Queued ICE error:", error);
        }
    }
}

// Close video connection
function closeVideoConnection() {
    if (peerConnection) {
        peerConnection.close();
        peerConnection = null;
    }

    remoteVideo.srcObject = null;
    pendingOffer = null;
    pendingCandidates = [];
}

// Stop camera and microphone
function stopLocalMedia() {
    if (localStream) {
        localStream.getTracks().forEach(track => {
            track.stop();
        });

        localStream = null;
    }

    localVideo.srcObject = null;

    cameraBtn.textContent = "Camera ON";
    micBtn.textContent = "Mic ON";
}

// Stranger disconnected
socket.on("partner left", function () {
    isMatched = false;
    partnerId = null;

    closeVideoConnection();
    stopLocalMedia();

    status.textContent =
        "Stranger disconnected. Click Next Stranger.";
});

// Next Stranger
nextBtn.addEventListener("click", function () {
    isMatched = false;
    partnerId = null;

    messages.innerHTML = "";

    closeVideoConnection();
    stopLocalMedia();

    status.textContent = "Searching for a new stranger...";

    socket.emit("next stranger");
});

// Receive chat messages
socket.on("chat message", function (data) {
    const newMessage = document.createElement("p");

    if (data.senderId === socket.id) {
        newMessage.textContent = "You: " + data.text;
    } else {
        newMessage.textContent = "Stranger: " + data.text;
    }

    messages.appendChild(newMessage);
    messages.scrollTop = messages.scrollHeight;
});

// Send chat messages
function sendMessage() {
    const message = messageInput.value.trim();

    if (!message || !isMatched) return;

    socket.emit("chat message", message);
    messageInput.value = "";
}

sendBtn.addEventListener("click", sendMessage);

messageInput.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
        sendMessage();
    }
});

// End Call - Stop video for both users, keep text chat
endCallBtn.addEventListener("click", function () {
    if (peerConnection) {
        socket.emit("end-call");
    }

    closeVideoConnection();
    stopLocalMedia();

    status.textContent =
        "Video ended. Text chat is still available.";
});

// Partner ended video call
socket.on("call-ended", function () {
    closeVideoConnection();
    stopLocalMedia();

    status.textContent =
        "Stranger ended the video call. Text chat is still available.";
});


// Report User
if (reportBtn) {
    reportBtn.addEventListener("click", function () {
        if (!isMatched) {
            alert("First connect with a stranger!");
            return;
        }

        const reason = prompt(
            "Why are you reporting this user?\n\n1. Harassment\n2. Inappropriate behaviour\n3. Spam\n4. Other\n\nEnter number (1-4):"
        );

        if (reason === null) return;

        const reasons = {
            "1": "Harassment",
            "2": "Inappropriate behaviour",
            "3": "Spam",
            "4": "Other"
        };

        const selectedReason = reasons[reason.trim()];

        if (!selectedReason) {
            alert("Invalid choice. Please enter a number from 1 to 4.");
            return;
        }

        socket.emit("report-user", selectedReason);
    });
}

// Report confirmation
socket.on("report-success", function () {
    alert("Report submitted successfully. Thank you!");
});

socket.on("report-error", function (message) {
    alert(message);
});

// Block User
if (blockBtn) {
    blockBtn.addEventListener("click", function () {
        if (!isMatched) {
            alert("First connect with a stranger!");
            return;
        }

        const confirmBlock = confirm(
            "Are you sure you want to block this stranger?"
        );

        if (confirmBlock) {
            socket.emit("block-user");
        }
    });
}

// Block confirmation
socket.on("block-success", function () {
    isMatched = false;
    partnerId = null;

    closeVideoConnection();
    stopLocalMedia();

    status.textContent =
        "User blocked. Click Next Stranger to continue.";

    alert("User blocked successfully!");
});

// Block error
socket.on("block-error", function (message) {
    alert(message);
});
