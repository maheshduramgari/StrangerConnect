const mongoose = require("mongoose");

const banSchema = new mongoose.Schema({
    userId: {
        type: String,
        required: true,
        unique: true,
        index: true
    },
    reason: {
        type: String,
        default: "Violation of community rules",
        maxlength: 200
    },
    bannedAt: {
        type: Date,
        default: Date.now
    },
    bannedBy: {
        type: String,
        default: "Admin"
    }
});

const Ban = mongoose.model("Ban", banSchema);

module.exports = Ban;
