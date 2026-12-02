const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const cors = require('cors');

const app = express();
const PORT = 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DB_FILE = path.join(__dirname, 'folders.json');

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(PUBLIC_DIR));

const DEFAULT_CONTACTS = [
  { name: 'Marco Santos', number: '0917 555 0142' },
  { name: 'Bea Reyes', number: '0918 555 0189' },
  { name: 'Lia Cruz', number: '0995 555 0198' }
];

const DEFAULT_FOLDERS = {
  uriel: {
    name: 'Uriel Nacional',
    username: 'uriel',
    password: 'password123',
    isDarkMode: false,
    balances: {
      gcash: 15450.0,
      maya: 8200.5,
      bdo: 45300.0,
      paypal: 1250.0
    },
    contacts: [...DEFAULT_CONTACTS],
    transactions: [
      {
        id: 1,
        title: 'Shoes',
        amount: 3499.0,
        wallet: 'gcash',
        icon: 'fa-shoe-prints',
        timestamp: '2026-12-01 08:30 AM'
      },
      {
        id: 2,
        title: 'Coffee',
        amount: 185.0,
        wallet: 'maya',
        icon: 'fa-mug-hot',
        timestamp: '2026-12-01 07:45 AM'
      }
    ]
  }
};

function normalizeWallet(wallet) {
  const w = String(wallet || 'gcash').trim().toLowerCase();
  if (w === 'paymaya') return 'maya';
  return w;
}

function ensureFolderShape(folder) {
  return {
    ...folder,
    balances: {
      gcash: Number(folder.balances?.gcash ?? 0),
      maya: Number(folder.balances?.maya ?? folder.balances?.paymaya ?? 0),
      bdo: Number(folder.balances?.bdo ?? 0),
      paypal: Number(folder.balances?.paypal ?? 0)
    },
    contacts: Array.isArray(folder.contacts) && folder.contacts.length > 0
      ? folder.contacts
      : [...DEFAULT_CONTACTS],
    transactions: Array.isArray(folder.transactions) ? folder.transactions : []
  };
}

function loadFolders() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      if (raw && raw.trim()) {
        const parsed = JSON.parse(raw);
        const normalized = {};
        for (const key of Object.keys(parsed)) {
          normalized[key.toLowerCase()] = ensureFolderShape(parsed[key]);
        }
        return normalized;
      }
    }
  } catch (err) {
    console.error('Failed to read folders.json, using default folders:', err.message);
  }
  saveFolders(DEFAULT_FOLDERS);
  return JSON.parse(JSON.stringify(DEFAULT_FOLDERS));
}

function saveFolders(folders) {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(folders, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to write folders.json:', err.message);
  }
}

let userFolders = loadFolders();

function sanitizeFolder(folder) {
  if (!folder) return null;
  const shaped = ensureFolderShape(folder);
  const { password, ...safeData } = shaped;
  return safeData;
}

function getLocalIPv4() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return 'YOUR_LAPTOP_IP';
}

// Root route -> Expense.html
app.get('/', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'Expense.html'));
});

// Direct route helper -> paymaya.html
app.get('/paymaya', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'paymaya.html'));
});

// Sign up (create user folder)
app.post('/api/auth/signup', (req, res) => {
  const { name, username, password } = req.body || {};
  const cleanUser = String(username || '').trim().toLowerCase();

  if (!cleanUser || !password) {
    return res.status(400).json({ success: false, message: 'Username and password are required.' });
  }

  if (userFolders[cleanUser]) {
    return res.status(409).json({ success: false, message: 'User folder already exists. Please log in.' });
  }

  userFolders[cleanUser] = ensureFolderShape({
    name: String(name || cleanUser).trim(),
    username: cleanUser,
    password: String(password),
    isDarkMode: false,
    balances: {
      gcash: 10000.0,
      maya: 5000.0,
      bdo: 25000.0,
      paypal: 500.0
    },
    contacts: [...DEFAULT_CONTACTS],
    transactions: []
  });

  saveFolders(userFolders);
  return res.json({ success: true, folder: sanitizeFolder(userFolders[cleanUser]) });
});

// Log in (open user folder)
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  const cleanUser = String(username || '').trim().toLowerCase();

  const folder = userFolders[cleanUser];
  if (!folder) {
    return res.status(404).json({ success: false, message: `No user folder found for "${cleanUser}".` });
  }

  if (folder.password !== String(password)) {
    return res.status(401).json({ success: false, message: 'Incorrect password.' });
  }

  userFolders[cleanUser] = ensureFolderShape(folder);
  saveFolders(userFolders);
  return res.json({ success: true, folder: sanitizeFolder(userFolders[cleanUser]) });
});

// Fetch user folder
app.get('/api/user/:username', (req, res) => {
  const cleanUser = String(req.params.username || '').trim().toLowerCase();
  const folder = userFolders[cleanUser];

  if (!folder) {
    return res.status(404).json({ success: false, message: 'User folder not found.' });
  }

  userFolders[cleanUser] = ensureFolderShape(folder);
  return res.json({ success: true, folder: sanitizeFolder(userFolders[cleanUser]) });
});

// Save a contact inside a user's folder
app.post('/api/user/:username/contacts', (req, res) => {
  const cleanUser = String(req.params.username || '').trim().toLowerCase();
  const folder = userFolders[cleanUser];

  if (!folder) {
    return res.status(404).json({ success: false, message: 'User folder not found.' });
  }

  const name = String(req.body?.name || '').trim();
  const number = String(req.body?.number || '').trim() || '0917 000 0000';

  if (!name) {
    return res.status(400).json({ success: false, message: 'Contact name is required.' });
  }

  userFolders[cleanUser] = ensureFolderShape(folder);
  userFolders[cleanUser].contacts.unshift({ name, number });
  saveFolders(userFolders);

  return res.json({ success: true, folder: sanitizeFolder(userFolders[cleanUser]) });
});

// Update display name or dark mode
app.patch('/api/user/:username/settings', (req, res) => {
  const cleanUser = String(req.params.username || '').trim().toLowerCase();
  const folder = userFolders[cleanUser];

  if (!folder) {
    return res.status(404).json({ success: false, message: 'User folder not found.' });
  }

  userFolders[cleanUser] = ensureFolderShape(folder);

  if (typeof req.body?.name === 'string' && req.body.name.trim()) {
    userFolders[cleanUser].name = req.body.name.trim();
  }
  if (typeof req.body?.isDarkMode === 'boolean') {
    userFolders[cleanUser].isDarkMode = req.body.isDarkMode;
  }

  saveFolders(userFolders);
  return res.json({ success: true, folder: sanitizeFolder(userFolders[cleanUser]) });
});

// Record purchase or transfer deduction (supports GCash, Maya/PayMaya, BDO, PayPal)
app.post('/api/purchase', (req, res) => {
  const { username, item, title, price, amount, wallet, icon } = req.body || {};
  const cleanUser = String(username || 'uriel').trim().toLowerCase();
  const folder = userFolders[cleanUser];

  if (!folder) {
    return res.status(404).json({ success: false, message: `User folder "${cleanUser}" not found.` });
  }

  userFolders[cleanUser] = ensureFolderShape(folder);
  const targetFolder = userFolders[cleanUser];

  const itemName = String(item || title || 'Expense').trim();
  const cost = Number(price !== undefined ? price : amount);
  const selectedWallet = normalizeWallet(wallet);

  if (!itemName || Number.isNaN(cost) || cost <= 0) {
    return res.status(400).json({ success: false, message: 'Invalid item or amount.' });
  }

  if (targetFolder.balances[selectedWallet] === undefined) {
    return res.status(400).json({ success: false, message: `Invalid wallet "${selectedWallet}".` });
  }

  if (targetFolder.balances[selectedWallet] < cost) {
    return res.status(400).json({
      success: false,
      message: `Insufficient balance in ${selectedWallet.toUpperCase()} (₱${targetFolder.balances[selectedWallet].toFixed(2)}).`
    });
  }

  targetFolder.balances[selectedWallet] = Number((targetFolder.balances[selectedWallet] - cost).toFixed(2));

  const newTx = {
    id: Date.now(),
    title: itemName,
    amount: Number(cost.toFixed(2)),
    wallet: selectedWallet,
    icon: icon || 'fa-bag-shopping',
    timestamp: new Date().toLocaleString()
  };

  targetFolder.transactions.unshift(newTx);
  saveFolders(userFolders);

  console.log(`[PURCHASE] Folder: ${cleanUser} | ${itemName} | -₱${cost.toFixed(2)} (${selectedWallet})`);

  return res.json({
    success: true,
    message: `Paid ₱${cost.toFixed(2)} for ${itemName} via ${selectedWallet.toUpperCase()}.`,
    transaction: newTx,
    folder: sanitizeFolder(targetFolder)
  });
});

app.listen(PORT, '0.0.0.0', () => {
  const ip = getLocalIPv4();
  console.log('=====================================================');
  console.log('Personal Expense Tracker Server is running!');
  console.log(`Laptop Dashboard: http://localhost:${PORT}/Expense.html`);
  console.log(`Phone GCash Page:   http://${ip}:${PORT}/gcash.html`);
  console.log(`Phone PayMaya Page: http://${ip}:${PORT}/paymaya.html`);
  console.log('Press Ctrl + C to stop the server.');
  console.log('=====================================================');
});