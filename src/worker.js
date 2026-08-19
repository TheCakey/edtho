import { Hono } from "hono";
import { cors } from "hono/cors";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";

const app = new Hono();

// Helper to get D1 Database binding
function getDB(c) {
  const db = c.env.DB || c.env.edtho_db;
  if (!db) {
    throw new Error("D1 database binding (DB) is not configured in wrangler.jsonc");
  }
  return db;
}

// Security Middleware
app.use("*", async (c, next) => {
  await next();

  // Set Security Headers
  c.header(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https:; connect-src 'self' https:; frame-src 'self' https:; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https:; font-src 'self' https:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self';"
  );
  c.header("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "SAMEORIGIN");
  c.header("X-XSS-Protection", "1; mode=block");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  c.header("Cross-Origin-Resource-Policy", "cross-origin");

  if (c.req.path.startsWith("/note/")) {
    c.header("X-Robots-Tag", "noindex, nofollow");
  }
});

// Enable CORS for API routes
app.use("/api/*", cors());

// Helper Functions
function validateNoteContent(content) {
  if (typeof content !== "string") return false;
  if (Buffer.byteLength(content, "utf8") > 1024 * 1024) return false;
  return true;
}

function validateId(id) {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{1,255}$/.test(id);
}

function generateRandomId(length = 8) {
  return crypto
    .randomBytes(Math.ceil(length / 2))
    .toString("hex")
    .slice(0, length);
}

const DEFAULT_KEY = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

function getCryptoKey(key) {
  return key || DEFAULT_KEY;
}

function encryptContent(content, accessTokenKey) {
  if (!content) return "";
  try {
    const k = getCryptoKey(accessTokenKey);
    const key = Buffer.from(k, "hex").slice(0, 16);
    const contentBuffer = Buffer.from(content, "utf8");
    const encrypted = Buffer.alloc(contentBuffer.length);

    for (let i = 0; i < contentBuffer.length; i++) {
      encrypted[i] = contentBuffer[i] ^ key[i % key.length];
    }

    return encrypted.toString("base64");
  } catch (error) {
    console.error("Error encrypting content:", error);
    throw new Error("Failed to encrypt content");
  }
}

function decryptContent(encryptedContent, accessTokenKey) {
  if (!encryptedContent) return "";
  try {
    const k = getCryptoKey(accessTokenKey);
    const key = Buffer.from(k, "hex").slice(0, 16);
    const encrypted = Buffer.from(encryptedContent, "base64");
    const decrypted = Buffer.alloc(encrypted.length);

    for (let i = 0; i < encrypted.length; i++) {
      decrypted[i] = encrypted[i] ^ key[i % key.length];
    }

    return decrypted.toString("utf8");
  } catch (error) {
    console.error("Error decrypting content:", error);
    throw new Error("Failed to decrypt content");
  }
}

function encryptNoteId(id, accessTokenKey) {
  if (!id || typeof id !== "string") throw new Error("Invalid note ID");
  const k = getCryptoKey(accessTokenKey);
  const hmac = crypto.createHmac("sha256", k);
  hmac.update(id.toLowerCase());
  const fullDigest = hmac.digest();
  const truncated = fullDigest.slice(0, 9);
  return truncated.toString("base64url");
}

const SALT_ROUNDS = 12;

async function hashPassword(password) {
  const salt = await bcrypt.genSalt(SALT_ROUNDS);
  return await bcrypt.hash(password, salt);
}

async function comparePassword(password, hash) {
  return await bcrypt.compare(password, hash);
}

// ─────────────────────────────────────────────────────────────────────────────
// API ROUTES (Powered by Cloudflare D1 Serverless Database)
// ─────────────────────────────────────────────────────────────────────────────

// 1. Create a new note
app.post("/api/notes", async (c) => {
  try {
    const body = await c.req.json();
    let { content, customPath } = body;

    if (!validateNoteContent(content || "")) {
      return c.json({ error: "Invalid content" }, 400);
    }

    if (customPath && !validateId(customPath)) {
      return c.json({ error: "Invalid custom path" }, 400);
    }

    customPath = customPath?.toLowerCase();
    let id = (customPath || generateRandomId()).toLowerCase();

    const db = getDB(c);
    const encryptId = encryptNoteId(id, c.env.CRYPTO_ACCESS_TOKEN_KEY);

    if (customPath) {
      const existing = await db.prepare(
        "SELECT id FROM notes WHERE id = ?"
      ).bind(encryptId).first();

      if (existing) {
        return c.json({ error: "Custom URL already taken" }, 400);
      }
    }

    const encryptedContent = encryptContent(content || "", c.env.CRYPTO_ACCESS_TOKEN_KEY);
    const now = new Date().toISOString();

    await db.prepare(
      "INSERT INTO notes (id, content, password, visitCount, lastVisitedAt, createdAt, updatedAt) VALUES (?, ?, NULL, 0, ?, ?, ?)"
    ).bind(encryptId, encryptedContent, now, now, now).run();

    return c.json({ id, success: true }, 201);
  } catch (error) {
    console.error("Error creating note:", error);
    return c.json({ error: "Failed to create note" }, 500);
  }
});

// 2. Get a note
app.get("/api/notes/:id", async (c) => {
  const id = c.req.param("id").toLowerCase();

  if (!validateId(id)) {
    return c.json({ error: "Invalid ID format" }, 400);
  }

  try {
    const db = getDB(c);
    const encryptId = encryptNoteId(id, c.env.CRYPTO_ACCESS_TOKEN_KEY);
    const note = await db.prepare(
      "SELECT * FROM notes WHERE id = ?"
    ).bind(encryptId).first();

    if (!note) {
      return c.json({ error: "Note not found", exists: false }, 404);
    }

    // Safely update visit count in background without crashing the request
    try {
      const updatePromise = db.prepare(
        "UPDATE notes SET visitCount = visitCount + 1, lastVisitedAt = ? WHERE id = ?"
      ).bind(new Date().toISOString(), encryptId).run();

      if (c.executionCtx && typeof c.executionCtx.waitUntil === "function") {
        c.executionCtx.waitUntil(updatePromise);
      } else {
        await updatePromise;
      }
    } catch (visitErr) {
      console.warn("Could not update visit count:", visitErr);
    }

    if (note.password) {
      return c.json({
        id,
        exists: true,
        passwordProtected: true,
        unlocked: false,
        content: null,
      });
    }

    const decryptedContent = decryptContent(note.content, c.env.CRYPTO_ACCESS_TOKEN_KEY);
    return c.json({
      id,
      exists: true,
      passwordProtected: false,
      unlocked: true,
      content: decryptedContent,
    });
  } catch (error) {
    console.error("Error fetching note:", error);
    return c.json({ error: "Failed to fetch note" }, 500);
  }
});

// 3. Update a note
app.put("/api/notes/:id", async (c) => {
  const id = c.req.param("id").toLowerCase();
  const body = await c.req.json();
  const { content } = body;

  if (!validateId(id)) {
    return c.json({ error: "Invalid ID format" }, 400);
  }

  if (!validateNoteContent(content)) {
    return c.json({ error: "Invalid content" }, 400);
  }

  try {
    const db = getDB(c);
    const encryptId = encryptNoteId(id, c.env.CRYPTO_ACCESS_TOKEN_KEY);
    const encryptedContent = encryptContent(content, c.env.CRYPTO_ACCESS_TOKEN_KEY);

    const result = await db.prepare(
      "UPDATE notes SET content = ?, updatedAt = ? WHERE id = ?"
    ).bind(encryptedContent, new Date().toISOString(), encryptId).run();

    if (result.meta.changes === 0) {
      return c.json({ error: "Note not found" }, 404);
    }

    return c.json({ success: true });
  } catch (error) {
    console.error("Error updating note:", error);
    return c.json({ error: "Failed to update note" }, 500);
  }
});

// 4. Update note slug
app.put("/api/notes/:id/slug", async (c) => {
  const id = c.req.param("id").toLowerCase();
  const body = await c.req.json();
  const newSlug = body.newSlug?.toLowerCase();

  if (!validateId(id) || !validateId(newSlug)) {
    return c.json({ error: "Invalid ID format" }, 400);
  }

  try {
    const db = getDB(c);
    const encryptId = encryptNoteId(id, c.env.CRYPTO_ACCESS_TOKEN_KEY);
    const newEncryptedSlug = encryptNoteId(newSlug, c.env.CRYPTO_ACCESS_TOKEN_KEY);

    const existing = await db.prepare(
      "SELECT id FROM notes WHERE id = ?"
    ).bind(newEncryptedSlug).first();

    if (existing) {
      return c.json({ error: "Custom URL already taken" }, 400);
    }

    const result = await db.prepare(
      "UPDATE notes SET id = ?, updatedAt = ? WHERE id = ?"
    ).bind(newEncryptedSlug, new Date().toISOString(), encryptId).run();

    if (result.meta.changes === 0) {
      return c.json({ error: "Note not found" }, 404);
    }

    return c.json({ success: true, newSlug });
  } catch (error) {
    console.error("Error updating slug:", error);
    return c.json({ error: "Failed to update slug" }, 500);
  }
});

// 5. Set note password
app.post("/api/notes/:id/password", async (c) => {
  const id = c.req.param("id").toLowerCase();
  const body = await c.req.json();
  const { password } = body;

  if (!validateId(id)) {
    return c.json({ error: "Invalid ID format" }, 400);
  }

  if (!password || typeof password !== "string" || password.length < 4) {
    return c.json({ error: "Password must be at least 4 characters long" }, 400);
  }

  try {
    const db = getDB(c);
    const encryptId = encryptNoteId(id, c.env.CRYPTO_ACCESS_TOKEN_KEY);
    const hashedPassword = await hashPassword(password);

    const result = await db.prepare(
      "UPDATE notes SET password = ?, updatedAt = ? WHERE id = ?"
    ).bind(hashedPassword, new Date().toISOString(), encryptId).run();

    if (result.meta.changes === 0) {
      return c.json({ error: "Note not found" }, 404);
    }

    return c.json({ success: true, message: "Password set successfully" });
  } catch (error) {
    console.error("Error setting password:", error);
    return c.json({ error: "Server error while setting password" }, 500);
  }
});

// 6. Unlock a note
app.post("/api/notes/:id/unlock", async (c) => {
  const id = c.req.param("id").toLowerCase();
  const body = await c.req.json();
  const { password } = body;

  if (!validateId(id)) {
    return c.json({ error: "Invalid ID format" }, 400);
  }

  if (!password || typeof password !== "string") {
    return c.json({ error: "Please enter a password" }, 400);
  }

  try {
    const db = getDB(c);
    const encryptId = encryptNoteId(id, c.env.CRYPTO_ACCESS_TOKEN_KEY);
    const note = await db.prepare(
      "SELECT * FROM notes WHERE id = ?"
    ).bind(encryptId).first();

    if (!note) {
      return c.json({ error: "Note not found" }, 404);
    }

    if (!note.password) {
      return c.json({ error: "Note is not password protected" }, 400);
    }

    const match = await comparePassword(password, note.password);
    if (!match) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return c.json({ error: "Incorrect password" }, 401);
    }

    const decryptedContent = decryptContent(note.content, c.env.CRYPTO_ACCESS_TOKEN_KEY);
    return c.json({
      id,
      content: decryptedContent,
      passwordProtected: true,
      unlocked: true,
    });
  } catch (error) {
    console.error("Error unlocking note:", error);
    return c.json({ error: "Server error while checking password" }, 500);
  }
});

// 7. Note stats (admin only)
app.get("/api/stats", async (c) => {
  const adminKey = c.req.header("x-admin-key");
  if (!adminKey || adminKey !== c.env.ADMIN_KEY) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  try {
    const db = getDB(c);
    const totalRow = await db.prepare("SELECT COUNT(*) as count FROM notes").first();
    const protectedRow = await db.prepare("SELECT COUNT(*) as count FROM notes WHERE password IS NOT NULL").first();

    return c.json({ total: totalRow?.count || 0, protected: protectedRow?.count || 0 });
  } catch (error) {
    console.error("Error fetching stats:", error);
    return c.json({ error: "Server error" }, 500);
  }
});

// 8. Maintenance cleanup (admin only)
app.post("/api/maintenance/cleanup", async (c) => {
  const adminKey = c.req.header("x-admin-key");
  if (!adminKey || adminKey !== c.env.ADMIN_KEY) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  try {
    const db = getDB(c);
    const oneYearAgo = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString();
    const result = await db.prepare(
      "DELETE FROM notes WHERE lastVisitedAt < ?"
    ).bind(oneYearAgo).run();

    return c.json({
      success: true,
      deleted: result.meta.changes,
    });
  } catch (error) {
    console.error("Error cleaning up notes:", error);
    return c.json({ error: "Server error" }, 500);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// STATIC ASSET & SPA FALLBACK HANDLER
// ─────────────────────────────────────────────────────────────────────────────
app.all("*", async (c) => {
  if (!c.env.ASSETS) {
    return c.text("Asset binding not configured", 500);
  }

  const url = new URL(c.req.url);
  const pathname = url.pathname.toLowerCase();

  const specialPages = ["/privacy", "/terms", "/contact", "/about"];
  if (specialPages.includes(pathname)) {
    url.pathname = `${pathname}.html`;
    return c.env.ASSETS.fetch(new Request(url.toString(), c.req.raw));
  }

  // Try fetching the requested static asset (e.g. css, js, sitemap.xml, robots.txt)
  const response = await c.env.ASSETS.fetch(c.req.raw);
  if (response.status !== 404) {
    return response;
  }

  // Fallback to root (index.html) for SPA note routes (e.g. /98a74dd1, /asif)
  const rootUrl = new URL("/", c.req.url);
  return c.env.ASSETS.fetch(new Request(rootUrl.toString(), {
    method: "GET",
    headers: c.req.raw.headers,
  }));
});

export default app;
