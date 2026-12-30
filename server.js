'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const nodemailer = require('nodemailer');

const ROOT = __dirname;
const RATE_LIMIT = 12;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const MAX_BODY_BYTES = 45000;
const MAX_MESSAGES = 12;
const MAX_USER_CHARS = 1200;
const MAX_ASSISTANT_CHARS = 2400;
const MAX_HISTORY_CHARS = 20000;

const CONTACT_EMAIL = 'saqlainsharqi.tec@gmail.com';

const rateLimits = new Map();
let emailTransport;

loadEnvFile();

const portfolioFacts = `
You are the Portfolio AI Assistant for Saqlain Ali.
Answer questions using ONLY the portfolio facts below.
Do not invent personal information.
Be friendly, concise and professional.

INTRODUCTION
- Computer science student from Skardu, Pakistan.
- Builds mobile and AI projects using Flutter and Python.
- Interested in internships and collaborations.
- Languages: Shina, Urdu, English and Balti.
- Interests: cricket, volleyball and learning with others.

TECHNICAL SKILLS
- Python, Java, C#, C++, HTML, CSS, OOP.
- Flutter, Supabase, Flask.
- AI and Machine Learning.
- Microsoft Office.

PROJECTS
- SHARQI: Smart AI Assistant.
- ADORE: Smart Cloth Advisor.
- Tic Tac Toe.
- Counter App.

GitHub:
https://github.com/saqlainalisharqi9337

EXPERIENCE
- Teaching experience at Government Girls Middle School, Lasar.

EDUCATION
- BS Computer Science, University of Azad Jammu Kashmir.
- CGPA: 3.4.
- HSSC: 85%.
- SSC: 90%.

CERTIFICATES
- Decision Making.
- Developing AI Applications with Python and Flask.
- AI For Everyone.
- Programming Fundamentals.
- Mobile Application Development.

CONTACT
- Email: saqlainsharqi.tec@gmail.com
- Location: Skardu, Gilgit-Baltistan, Pakistan.
`;

// Load environment variables
function loadEnvFile() {
  const envPath = path.join(ROOT, '.env');

  if (!fs.existsSync(envPath)) return;

  const contents = fs.readFileSync(envPath, 'utf8');

  contents.split(/\r?\n/).forEach(function (line) {
    const match = line.match(
      /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/
    );

    if (!match || match[1] in process.env) return;

    let value = match[2];

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    process.env[match[1]] = value;
  });
}

// Security headers
function setCommonHeaders(response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');

  response.setHeader(
    'Referrer-Policy',
    'strict-origin-when-cross-origin'
  );
}

// Send JSON response
function sendJson(response, status, value) {
  setCommonHeaders(response);

  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });

  response.end(JSON.stringify(value));
}

// Read request body
function readJson(request) {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    let byteLength = 0;
    let settled = false;

    request.on('data', function (chunk) {
      if (settled) return;

      byteLength += chunk.length;

      if (byteLength > MAX_BODY_BYTES) {
        settled = true;

        const error = new Error('Request body is too large.');
        error.statusCode = 413;

        reject(error);
        return;
      }

      chunks.push(chunk);
    });

    request.on('end', function () {
      if (settled) return;

      try {
        const body = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(body));
      } catch {
        const error = new Error('Invalid JSON request.');
        error.statusCode = 400;
        reject(error);
      }
    });

    request.on('error', function (error) {
      if (!settled) reject(error);
    });
  });
}

// Get visitor IP
function clientAddress(request) {
  if (process.env.TRUST_PROXY === '1') {
    const forwarded = request.headers['x-forwarded-for'];

    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim();
    }
  }

  return request.socket.remoteAddress || 'unknown';
}

// Rate limiting
function consumeRateLimit(address) {
  const now = Date.now();
  let entry = rateLimits.get(address);

  if (!entry || entry.resetAt <= now) {
    if (rateLimits.size >= 5000) {
      for (const [key, value] of rateLimits) {
        if (value.resetAt <= now) {
          rateLimits.delete(key);
        }
      }
    }

    if (rateLimits.size >= 5000) {
      return {
        limited: true,
        retryAfter: 60
      };
    }

    entry = {
      count: 0,
      resetAt: now + RATE_WINDOW_MS
    };

    rateLimits.set(address, entry);
  }

  if (entry.count >= RATE_LIMIT) {
    return {
      limited: true,
      retryAfter: Math.max(
        1,
        Math.ceil((entry.resetAt - now) / 1000)
      )
    };
  }

  entry.count++;

  return { limited: false };
}

// Validate chatbot messages
function validateMessages(value) {
  if (
    !value ||
    !Array.isArray(value.messages) ||
    value.messages.length === 0 ||
    value.messages.length > MAX_MESSAGES
  ) {
    return { error: 'Invalid conversation.' };
  }

  let totalChars = 0;
  const messages = [];

  for (const message of value.messages) {
    if (
      !message ||
      !['user', 'assistant'].includes(message.role) ||
      typeof message.content !== 'string'
    ) {
      return { error: 'Invalid message.' };
    }

    const content = message.content.trim();

    const maxChars =
      message.role === 'user'
        ? MAX_USER_CHARS
        : MAX_ASSISTANT_CHARS;

    if (!content || content.length > maxChars) {
      return { error: 'Message is too long or empty.' };
    }

    totalChars += content.length;

    if (totalChars > MAX_HISTORY_CHARS) {
      return { error: 'Conversation is too long.' };
    }

    messages.push({
      role: message.role,
      content: content
    });
  }

  if (messages[messages.length - 1].role !== 'user') {
    return { error: 'Latest message must be from the visitor.' };
  }

  return { messages: messages };
}

// Chatbot endpoint
async function handleChat(request, response) {
  if (request.method !== 'POST') {
    return sendJson(response, 405, {
      error: 'Use POST.'
    });
  }

  const limit = consumeRateLimit(clientAddress(request));

  if (limit.limited) {
    return sendJson(response, 429, {
      error: 'Too many messages. Please wait.'
    });
  }

  let body;

  try {
    body = await readJson(request);
  } catch (error) {
    return sendJson(response, error.statusCode || 400, {
      error: error.message
    });
  }

  const validated = validateMessages(body);

  if (validated.error) {
    return sendJson(response, 400, {
      error: validated.error
    });
  }

  if (!process.env.OPENAI_API_KEY) {
    return sendJson(response, 503, {
      error: 'AI assistant is not configured.'
    });
  }

  try {
    const upstream = await fetch(
      'https://api.openai.com/v1/chat/completions',
      {
        method: 'POST',

        headers: {
          Authorization: 'Bearer ' + process.env.OPENAI_API_KEY,
          'Content-Type': 'application/json'
        },

        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || 'gpt-4o-mini',

          messages: [
            {
              role: 'system',
              content: portfolioFacts
            },
            ...validated.messages
          ],

          max_tokens: 350,
          temperature: 0.25
        }),

        signal: AbortSignal.timeout(25000)
      }
    );

    if (!upstream.ok) {
      return sendJson(response, 502, {
        error: 'AI service could not answer.'
      });
    }

    const result = await upstream.json();

    const reply = result.choices?.[0]?.message?.content;

    if (!reply) {
      return sendJson(response, 502, {
        error: 'AI returned an empty response.'
      });
    }

    return sendJson(response, 200, {
      reply: reply.trim()
    });

  } catch (error) {
    console.error('Chat error:', error.message);

    return sendJson(response, 502, {
      error: 'Could not connect to the AI service.'
    });
  }
}

// Validate contact form
function validateContact(value) {
  if (!value || typeof value !== 'object') {
    return { error: 'Invalid contact details.' };
  }

  const fields = ['name', 'email', 'subject', 'message'];

  if (fields.some(field => typeof value[field] !== 'string')) {
    return {
      error: 'Enter your name, email, subject and message.'
    };
  }

  const contact = {
    name: value.name.trim(),
    email: value.email.trim(),
    subject: value.subject.trim(),
    message: value.message.trim()
  };

  if (!contact.name || contact.name.length > 100) {
    return { error: 'Invalid name.' };
  }

  if (
    contact.email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email)
  ) {
    return { error: 'Enter a valid email.' };
  }

  if (
    !contact.subject ||
    contact.subject.length > 150 ||
    /[\r\n]/.test(contact.subject)
  ) {
    return { error: 'Invalid subject.' };
  }

  if (!contact.message || contact.message.length > 5000) {
    return { error: 'Invalid message.' };
  }

  return { contact: contact };
}

// Configure Nodemailer
function getEmailTransport() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 465);
  const user = process.env.SMTP_USER;
  const password = process.env.SMTP_PASSWORD;

  if (!host || !user || !password) {
    return null;
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }

  if (!emailTransport) {
    emailTransport = nodemailer.createTransport({
      host: host,
      port: port,

      secure:
        process.env.SMTP_SECURE === '1' ||
        process.env.SMTP_SECURE === 'true',

      auth: {
        user: user,
        pass: password
      },

      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000
    });
  }

  return emailTransport;
}

// Contact form endpoint
async function handleContact(request, response) {
  if (request.method !== 'POST') {
    return sendJson(response, 405, {
      error: 'Use POST to send a message.'
    });
  }

  const transport = getEmailTransport();

  if (!transport) {
    return sendJson(response, 503, {
      error: 'Email delivery is not configured.'
    });
  }

  const limit = consumeRateLimit(
    'contact:' + clientAddress(request)
  );

  if (limit.limited) {
    return sendJson(response, 429, {
      error: 'Too many messages. Please wait.'
    });
  }

  let body;

  try {
    body = await readJson(request);
  } catch (error) {
    return sendJson(response, error.statusCode || 400, {
      error: error.message
    });
  }

  const validated = validateContact(body);

  if (validated.error) {
    return sendJson(response, 400, {
      error: validated.error
    });
  }

  const contact = validated.contact;

  try {
    await transport.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,

      to: CONTACT_EMAIL,

      replyTo: {
        name: contact.name,
        address: contact.email
      },

      subject: '[Portfolio contact] ' + contact.subject,

      text:
        'Name: ' + contact.name +
        '\nEmail: ' + contact.email +
        '\n\nMessage:\n' + contact.message
    });

    return sendJson(response, 200, {
      message: 'Your message has been sent successfully!'
    });

  } catch (error) {
    console.error(
      'Email delivery failed:',
      error.code || error.message
    );

    return sendJson(response, 502, {
      error: 'Message could not be sent. Please try again.'
    });
  }
}

// Locate frontend files
function staticFileFor(pathname) {
  if (pathname === '/') {
    return path.join(ROOT, 'index.html');
  }

  if (
    pathname === '/index.html' ||
    pathname === '/chatbot.css' ||
    pathname === '/chatbot.js' ||
    pathname === '/contact.js'
  ) {
    return path.join(ROOT, pathname.slice(1));
  }

  if (/^\/access\/[A-Za-z0-9._-]+$/.test(pathname)) {
    return path.resolve(ROOT, '.' + pathname);
  }

  return null;
}

// Serve frontend
async function handleStatic(request, response, pathname) {
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405);
    return response.end('Method not allowed');
  }

  const filename = staticFileFor(pathname);

  if (!filename) {
    response.writeHead(404);
    return response.end('Not found');
  }

  let content;

  try {
    content = await fs.promises.readFile(filename);
  } catch (error) {
    if (
      error.code === 'ENOENT' ||
      error.code === 'EISDIR'
    ) {
      response.writeHead(404);
      return response.end('Not found');
    }

    throw error;
  }

  const extension = path.extname(filename).toLowerCase();

  const types = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
  };

  setCommonHeaders(response);

  response.writeHead(200, {
    'Content-Type':
      types[extension] || 'application/octet-stream',

    'Cache-Control': 'no-cache'
  });

  if (request.method === 'HEAD') {
    return response.end();
  }

  response.end(content);
}

// Create HTTP server
const server = http.createServer(
  async function (request, response) {
    let pathname;

    try {
      pathname = decodeURIComponent(
        new URL(
          request.url,
          'http://localhost'
        ).pathname
      );
    } catch {
      response.writeHead(400);
      return response.end('Bad request');
    }

    // Chatbot API
    if (pathname === '/api/chat') {
      try {
        await handleChat(request, response);
      } catch (error) {
        console.error('Chat error:', error.message);

        if (!response.headersSent) {
          sendJson(response, 500, {
            error: 'Unexpected chatbot error.'
          });
        } else {
          response.destroy();
        }
      }

      return;
    }

    // Contact form API
    if (pathname === '/api/contact') {
      try {
        await handleContact(request, response);
      } catch (error) {
        console.error('Contact error:', error.message);

        if (!response.headersSent) {
          sendJson(response, 500, {
            error: 'Unexpected contact form error.'
          });
        } else {
          response.destroy();
        }
      }

      return;
    }

    // Frontend
    try {
      await handleStatic(request, response, pathname);
    } catch (error) {
      console.error('Static file error:', error.message);

      if (!response.headersSent) {
        response.writeHead(500);
        response.end('Internal server error');
      } else {
        response.destroy();
      }
    }
  }
);

server.requestTimeout = 30000;
server.headersTimeout = 35000;

// Start server
const port = Number(process.env.PORT || 3000);

if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error('Invalid PORT value.');
}

server.listen(port, '0.0.0.0', function () {
  const address = server.address();

  console.log(
    'Portfolio server listening on port ' +
    address.port
  );

  console.log(
    'Open http://localhost:' + address.port
  );
});