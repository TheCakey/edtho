const mongoose = require('mongoose');

// Note Schema definition
const noteSchema = new mongoose.Schema({
  id: {
    type: String,
    required: true,
    unique: true,
    trim: true
  },
  content: {
    type: String,
    default: ''
  },
  password: {
    type: String,
    default: null
  },
  visitCount: {
    type: Number,
    default: 0
  },
  lastVisitedAt: {
    type: Date,
    default: Date.now
  }
}, {
  timestamps: true // This will add createdAt and updatedAt fields automatically
});

// Create indexes for better performance
noteSchema.index({ createdAt: -1 });
noteSchema.index({ visitCount: -1 });

// TTL Index 1: Automatically deletes notes not visited in 365 days (1 year)
noteSchema.index({ lastVisitedAt: 1 }, { expireAfterSeconds: 31536000 });

// TTL Index 2: Automatically deletes empty/abandoned notes (content === "") after 24 hours (86400s)
noteSchema.index(
  { createdAt: 1 },
  {
    expireAfterSeconds: 86400,
    partialFilterExpression: { content: "" }
  }
);

// Create and export the Note model
const Note = mongoose.model('Note', noteSchema);

module.exports = Note; 