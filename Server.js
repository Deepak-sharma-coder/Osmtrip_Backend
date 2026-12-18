require('dotenv').config({ quiet: true });   // read the .env file

// If your internet blocks MongoDB's DNS lookup, set DNS_SERVERS in .env
if (process.env.DNS_SERVERS) {
  require('node:dns').setServers(process.env.DNS_SERVERS.split(',').map((s) => s.trim()));
}

const express = require('express');          // tool to build the server
const mongoose = require('mongoose');        // tool to talk to MongoDB
const cors = require('cors');                // allows our website to call this server
const helmet = require('helmet');            // adds basic security headers
const { rateLimit } = require('express-rate-limit'); // stops spam

const PORT = process.env.PORT || 4000;       // use hosting's port, else 4000
const MONGODB_URI = process.env.MONGODB_URI; // database link from .env
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '') // list of allowed websites
  .split(',')                                // cut the text at every comma
  .map((origin) => origin.trim())            // remove extra spaces
  .filter(Boolean);                          // remove empty items

// ---------- Model: what one review looks like in the database ----------
const reviewSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },     // text, needed, max 60 letters
    rating: { type: Number, required: true, min: 1, max: 5 },              // number from 1 to 5
    comment: { type: String, required: true, trim: true, maxlength: 1000 } // text, needed, max 1000 letters
  },
  { timestamps: true }   // MongoDB adds createdAt and updatedAt by itself
);

reviewSchema.index({ createdAt: -1 });  // makes "newest first" fast

const Review = mongoose.model('Review', reviewSchema); // we use "Review" to save and read

// ---------- App setup ----------
const app = express();   // create the server

app.set('trust proxy', 1); // hosting puts a proxy in front; this lets us see the real visitor IP

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } })); // security headers

app.use(
  cors({
    origin(origin, callback) {
      // no origin (like curl) or an allowed website -> OK
      if (!origin || ALLOWED_ORIGINS.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, false); // any other website -> browser blocks it
    },
    methods: ['GET', 'POST'],          // only these two actions are allowed
    allowedHeaders: ['Content-Type']
  })
);

app.use(express.json({ limit: '10kb' })); // read JSON sent by the form (max 10 KB)

// Allow only 5 review submissions per person every 15 minutes
const postLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,   // 15 minutes
  limit: 5,                   // 5 submissions
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many reviews submitted. Please try again in a few minutes.' }
});

// ---------- Routes ----------

// Quick check that the server is running
app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

// GET: send ALL reviews to the Review page
app.get('/api/reviews', async (req, res) => {
  try {
    const reviews = await Review.find()          // get reviews from the database
      .sort({ createdAt: -1 })                   // newest first
      .limit(200)                                // max 200 reviews
      .select('name rating comment createdAt')   // send only these fields
      .lean();                                   // plain simple objects

    res.set('Cache-Control', 'no-store');        // always fresh, never old copy
    res.json(reviews);                           // send them to the browser
  } catch (err) {
    console.error('GET /api/reviews failed:', err);
    res.status(500).json({ error: 'Could not load reviews.' });
  }
});

// POST: save a NEW review from the form
app.post('/api/reviews', postLimiter, async (req, res) => {
  const { name, rating, comment } = req.body || {};  // take the 3 values sent by the form

  // name and comment must be text
  if (typeof name !== 'string' || typeof comment !== 'string') {
    return res.status(400).json({ error: 'Name and review are required.' });
  }

  const cleanName = name.trim();       // remove spaces at start and end
  const cleanComment = comment.trim();
  const ratingNumber = Number(rating); // change "4" into 4

  if (!cleanName || cleanName.length > 60) {
    return res.status(400).json({ error: 'Name must be 1 to 60 characters.' });
  }
  if (!Number.isInteger(ratingNumber) || ratingNumber < 1 || ratingNumber > 5) {
    return res.status(400).json({ error: 'Rating must be a whole number from 1 to 5.' });
  }
  if (!cleanComment || cleanComment.length > 1000) {
    return res.status(400).json({ error: 'Review must be 1 to 1000 characters.' });
  }

  try {
    const review = await Review.create({   // save in MongoDB
      name: cleanName,
      rating: ratingNumber,
      comment: cleanComment
    });

    res.status(201).json({                 // 201 = created. Send the saved review back.
      _id: review._id,
      name: review.name,
      rating: review.rating,
      comment: review.comment,
      createdAt: review.createdAt
    });
  } catch (err) {
    console.error('POST /api/reviews failed:', err);
    res.status(500).json({ error: 'Could not save your review. Please try again.' });
  }
});

// ---------- Errors ----------

// Any other URL -> "not found"
app.use((req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

// Handles broken requests (for example, bad JSON)
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({
    error: status === 400 ? 'Invalid request.' : 'Something went wrong.'
  });
});

// ---------- Start ----------
async function start() {
  if (!MONGODB_URI) {                       // no database link -> stop with a message
    console.error('Missing MONGODB_URI. Copy .env.example to .env and fill it in.');
    process.exit(1);
  }

  await mongoose.connect(MONGODB_URI);      // connect to MongoDB
  console.log('MongoDB connected');

  app.listen(PORT, () => console.log(`The Server is running on port ${PORT}`)); // start listening
}

// Run start() only when we run "node server.js"
if (require.main === module) {
  start().catch((err) => {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  });
}

module.exports = { app, Review };  // export so tests can use them