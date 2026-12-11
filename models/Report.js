const mongoose = require("mongoose");

const reportSchema = new mongoose.Schema({
    reportedUser: {
        type: String,
        required: true
    },
    reportedBy: {
        type: String,
        required: true
    },
    reportedUserId: {
        type: String,
        index: true
    },
    reportedByUserId: {
        type: String,
        index: true
    },
    reason: {
        type: String,
        required: true,
        maxlength: 200
    },
    status: {
        type: String,
        enum: ["Pending", "Reviewed"],
        default: "Pending"
    },
    reviewedAt: {
        type: Date,
        default: null
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});

const Report = mongoose.model("Report", reportSchema);

module.exports = Report;
