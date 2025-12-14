const express = require('express');
const cors = require('cors');
const multer = require('multer');
const fs = require('fs-extra');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = process.env.PORT || 3000;

// Enable CORS for frontend
app.use(cors());
app.use(express.json());

// Create uploads directory
const uploadDir = path.join(__dirname, 'uploads');
fs.ensureDirSync(uploadDir);

// Configure multer for file uploads (supports up to 30GB)
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueId = uuidv4();
    const extension = path.extname(file.originalname);
    cb(null, `${uniqueId}${extension}`);
  }
});

// File filter to accept any file type
const fileFilter = (req, file, cb) => {
  cb(null, true); // Accept all files
};

const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: {
    fileSize: 30 * 1024 * 1024 * 1024, // 30GB limit
  }
});

// Store active shares in memory (in production, use a database)
const activeShares = new Map();

// Upload endpoint
app.post('/upload', upload.single('file'), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ 
        success: false, 
        error: 'No file uploaded' 
      });
    }

    const code = req.body.code || generateCode();
    const fileInfo = {
      filename: req.file.originalname,
      storedName: req.file.filename,
      size: req.file.size,
      type: req.file.mimetype,
      path: req.file.path,
      uploadTime: new Date().toISOString(),
      downloadCount: 0
    };

    // Store share information
    activeShares.set(code, fileInfo);

    // Clean up old files after 24 hours
    setTimeout(() => {
      if (activeShares.has(code)) {
        const file = activeShares.get(code);
        fs.unlink(file.path).catch(console.error);
        activeShares.delete(code);
      }
    }, 24 * 60 * 60 * 1000);

    res.json({
      success: true,
      code: code,
      filename: fileInfo.filename,
      size: fileInfo.size
    });

  } catch (error) {
    console.error('Upload error:', error);
    res.status(500).json({ 
      success: false, 
      error: error.message 
    });
  }
});

// Check share code endpoint
app.get('/check/:code', (req, res) => {
  const code = req.params.code;
  
  if (activeShares.has(code)) {
    const fileInfo = activeShares.get(code);
    res.json({
      exists: true,
      filename: fileInfo.filename,
      size: fileInfo.size,
      type: fileInfo.type,
      uploadTime: fileInfo.uploadTime
    });
  } else {
    res.json({ exists: false });
  }
});

// Download endpoint
app.get('/download/:code', (req, res) => {
  const code = req.params.code;
  
  if (!activeShares.has(code)) {
    return res.status(404).json({ 
      success: false, 
      error: 'File not found or expired' 
    });
  }

  const fileInfo = activeShares.get(code);
  
  // Increment download count
  fileInfo.downloadCount += 1;
  
  // Check if file exists
  if (!fs.existsSync(fileInfo.path)) {
    activeShares.delete(code);
    return res.status(404).json({ 
      success: false, 
      error: 'File no longer exists' 
    });
  }

  // Set headers for download
  res.setHeader('Content-Type', fileInfo.type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(fileInfo.filename)}"`);
  res.setHeader('Content-Length', fileInfo.size);

  // Stream the file
  const fileStream = fs.createReadStream(fileInfo.path);
  fileStream.pipe(res);

  // Handle stream errors
  fileStream.on('error', (error) => {
    console.error('Stream error:', error);
    res.status(500).end();
  });
});

// List active shares (for monitoring)
app.get('/shares', (req, res) => {
  const shares = Array.from(activeShares.entries()).map(([code, info]) => ({
    code,
    filename: info.filename,
    size: info.size,
    uploadTime: info.uploadTime,
    downloadCount: info.downloadCount
  }));
  
  res.json({ shares });
});

// Clean up endpoint (optional)
app.delete('/cleanup', (req, res) => {
  const now = Date.now();
  let deleted = 0;
  
  for (const [code, info] of activeShares.entries()) {
    const uploadTime = new Date(info.uploadTime).getTime();
    const age = now - uploadTime;
    
    if (age > 24 * 60 * 60 * 1000) { // Older than 24 hours
      fs.unlink(info.path).catch(console.error);
      activeShares.delete(code);
      deleted++;
    }
  }
  
  res.json({ 
    success: true, 
    message: `Deleted ${deleted} old files` 
  });
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    shares: activeShares.size,
    uptime: process.uptime()
  });
});

// Generate a 6-digit code
function generateCode() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

// Start server
app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
  console.log(`📁 Upload directory: ${uploadDir}`);
  console.log(`🌐 Access frontend at: http://localhost:${PORT} (if serving static files)`);
});

// Serve static frontend files (optional)
app.use(express.static(path.join(__dirname, '../frontend')));