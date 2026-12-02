const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const cors = require('cors');

const app = express();
const PORT = 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DB_FILE = path.join(__dirname, 'folders.json');

const ADMIN_USERNAME = 'admin123';
const ADMIN_PASSWORD = 'password12345';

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
    gmail: 'uriel@gmail.com',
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
        type: 'expense',
        icon: 'fa-shoe-prints',
        timestamp: '2026-12-01 08:30 AM'
      },
      {
        id: 2,
        title: 'Coffee',
        amount: 185.0,
        wallet: 'maya',
        type: 'expense',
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
    gmail: folder.gmail || `${String(folder.username || 'user').toLowerCase()}@gmail.com`,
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

function findUserKeyByIdentifier(identifier) {
  const cleanId = String(identifier || '').trim().toLowerCase();
  if (!cleanId) return null;

  if (userFolders[cleanId]) {
    return cleanId;
  }

  return Object.keys(userFolders).find((key) => {
    const folder = userFolders[key];
    return (
      String(folder.username || '').toLowerCase() === cleanId ||
      String(folder.gmail || '').toLowerCase() === cleanId
    );
  }) || null;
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

app.get('/', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'Expense.html'));
});

app.get('/paymaya', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'paymaya.html'));
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

app.post('/api/auth/signup', (req, res) => {
  const { name, username, gmail, password } = req.body || {};
  const cleanUser = String(username || '').trim().toLowerCase();

  if (!cleanUser || !password) {
    return res.status(400).json({ success: false, message: 'Username and password are required.' });
  }

  if (cleanUser === ADMIN_USERNAME) {
    return res.status(409).json({ success: false, message: 'That username is reserved for admin.' });
  }

  if (userFolders[cleanUser]) {
    return res.status(409).json({ success: false, message: 'User folder already exists. Please log in.' });
  }

  userFolders[cleanUser] = ensureFolderShape({
    name: String(name || cleanUser).trim(),
    username: cleanUser,
    gmail: String(gmail || `${cleanUser}@gmail.com`).trim().toLowerCase(),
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

app.post('/api/auth/login', (req, res) => {
  const { username, identifier, password } = req.body || {};
  const loginId = String(identifier || username || '').trim().toLowerCase();

  if (loginId === ADMIN_USERNAME) {
    if (String(password) !== ADMIN_PASSWORD) {
      return res.status(401).json({ success: false, message: 'Incorrect admin password.' });
    }
    return res.json({
      success: true,
      isAdmin: true,
      redirectTo: '/admin.html'
    });
  }

  const userKey = findUserKeyByIdentifier(loginId);

  if (!userKey || !userFolders[userKey]) {
    return res.status(404).json({ success: false, message: `No user folder found for "${String(loginId || '').trim()}".` });
  }

  const folder = userFolders[userKey];
  if (folder.password !== String(password)) {
    return res.status(401).json({ success: false, message: 'Incorrect password.' });
  }

  userFolders[userKey] = ensureFolderShape(folder);
  saveFolders(userFolders);
  return res.json({ success: true, isAdmin: false, folder: sanitizeFolder(userFolders[userKey]) });
});

app.get('/api/user/:username', (req, res) => {
  const userKey = findUserKeyByIdentifier(req.params.username);
  const folder = userKey ? userFolders[userKey] : null;

  if (!folder) {
    return res.status(404).json({ success: false, message: 'User folder not found.' });
  }

  userFolders[userKey] = ensureFolderShape(folder);
  return res.json({ success: true, folder: sanitizeFolder(userFolders[userKey]) });
});

app.post('/api/user/:username/contacts', (req, res) => {
  const userKey = findUserKeyByIdentifier(req.params.username);
  const folder = userKey ? userFolders[userKey] : null;

  if (!folder) {
    return res.status(404).json({ success: false, message: 'User folder not found.' });
  }

  const name = String(req.body?.name || '').trim();
  const number = String(req.body?.number || '').trim() || '0917 000 0000';

  if (!name) {
    return res.status(400).json({ success: false, message: 'Contact name is required.' });
  }

  userFolders[userKey] = ensureFolderShape(folder);
  userFolders[userKey].contacts.unshift({ name, number });
  saveFolders(userFolders);

  return res.json({ success: true, folder: sanitizeFolder(userFolders[userKey]) });
});

app.delete('/api/user/:username/contacts/:index', (req, res) => {
  const userKey = findUserKeyByIdentifier(req.params.username);
  const folder = userKey ? userFolders[userKey] : null;

  if (!folder) {
    return res.status(404).json({ success: false, message: 'User folder not found.' });
  }

  userFolders[userKey] = ensureFolderShape(folder);
  const idx = Number(req.params.index);

  if (Number.isNaN(idx) || idx < 0 || idx >= userFolders[userKey].contacts.length) {
    return res.status(404).json({ success: false, message: 'Contact not found.' });
  }

  userFolders[userKey].contacts.splice(idx, 1);
  saveFolders(userFolders);

  return res.json({ success: true, message: 'Contact deleted.', folder: sanitizeFolder(userFolders[userKey]) });
});

app.patch('/api/user/:username/settings', (req, res) => {
  const userKey = findUserKeyByIdentifier(req.params.username);
  const folder = userKey ? userFolders[userKey] : null;

  if (!folder) {
    return res.status(404).json({ success: false, message: 'User folder not found.' });
  }

  userFolders[userKey] = ensureFolderShape(folder);

  if (typeof req.body?.name === 'string' && req.body.name.trim()) {
    userFolders[userKey].name = req.body.name.trim();
  }
  if (typeof req.body?.isDarkMode === 'boolean') {
    userFolders[userKey].isDarkMode = req.body.isDarkMode;
  }

  saveFolders(userFolders);
  return res.json({ success: true, folder: sanitizeFolder(userFolders[userKey]) });
});

app.delete('/api/user/:username/transactions/:id', (req, res) => {
  const userKey = findUserKeyByIdentifier(req.params.username);
  const folder = userKey ? userFolders[userKey] : null;

  if (!folder) {
    return res.status(404).json({ success: false, message: 'User folder not found.' });
  }

  userFolders[userKey] = ensureFolderShape(folder);
  const txId = Number(req.params.id);
  const beforeCount = userFolders[userKey].transactions.length;

  userFolders[userKey].transactions = userFolders[userKey].transactions.filter(
    (tx) => Number(tx.id) !== txId
  );

  if (userFolders[userKey].transactions.length === beforeCount) {
    return res.status(404).json({ success: false, message: 'Transaction not found.' });
  }

  saveFolders(userFolders);
  return res.json({ success: true, message: 'Transaction deleted.', folder: sanitizeFolder(userFolders[userKey]) });
});

app.post('/api/purchase', (req, res) => {
  const { username, item, title, price, amount, wallet, icon } = req.body || {};
  const userKey = findUserKeyByIdentifier(username || 'uriel');
  const folder = userKey ? userFolders[userKey] : null;

  if (!folder) {
    return res.status(404).json({ success: false, message: `User folder "${String(username || 'uriel')}" not found.` });
  }

  userFolders[userKey] = ensureFolderShape(folder);
  const targetFolder = userFolders[userKey];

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
    type: 'expense',
    icon: icon || 'fa-bag-shopping',
    timestamp: new Date().toLocaleString()
  };

  targetFolder.transactions.unshift(newTx);
  saveFolders(userFolders);

  console.log(`[PURCHASE] Folder: ${userKey} | ${itemName} | -₱${cost.toFixed(2)} (${selectedWallet})`);

  return res.json({
    success: true,
    message: `Paid ₱${cost.toFixed(2)} for ${itemName} via ${selectedWallet.toUpperCase()}.`,
    transaction: newTx,
    folder: sanitizeFolder(targetFolder)
  });
});

app.get('/api/admin/users', (req, res) => {
  userFolders = loadFolders();
  const usersList = Object.keys(userFolders).map((key) => sanitizeFolder(userFolders[key]));
  return res.json({ success: true, users: usersList });
});

app.post('/api/admin/send-money', (req, res) => {
  const { identifier, username, wallet, amount, note } = req.body || {};
  const userKey = findUserKeyByIdentifier(identifier || username);
  const selectedWallet = normalizeWallet(wallet);
  const creditAmount = Number(amount);
  const transferNote = String(note || 'External Deposit Transfer').trim() || 'External Deposit Transfer';

  if (!userKey) {
    return res.status(400).json({ success: false, message: 'Recipient username or Gmail is required.' });
  }

  if (Number.isNaN(creditAmount) || creditAmount <= 0) {
    return res.status(400).json({ success: false, message: 'Amount must be greater than 0.' });
  }

  const folder = userFolders[userKey];
  if (!folder) {
    return res.status(404).json({ success: false, message: 'User folder not found.' });
  }

  userFolders[userKey] = ensureFolderShape(folder);
  const targetFolder = userFolders[userKey];

  if (targetFolder.balances[selectedWallet] === undefined) {
    return res.status(400).json({ success: false, message: `Invalid wallet "${selectedWallet}".` });
  }

  const roundedAmount = Number(creditAmount.toFixed(2));
  targetFolder.balances[selectedWallet] = Number((targetFolder.balances[selectedWallet] + roundedAmount).toFixed(2));

  const newTx = {
    id: Date.now(),
    title: transferNote,
    amount: roundedAmount,
    wallet: selectedWallet,
    type: 'deposit',
    icon: 'fa-paper-plane',
    timestamp: new Date().toLocaleString()
  };

  targetFolder.transactions.unshift(newTx);
  saveFolders(userFolders);

  console.log(`[ADMIN TRANSFER] Folder: ${userKey} | +₱${roundedAmount.toFixed(2)} (${selectedWallet}) | ${transferNote}`);

  return res.json({
    success: true,
    username: targetFolder.username,
    message: `Sent ₱${roundedAmount.toFixed(2)} to ${targetFolder.username}'s ${selectedWallet.toUpperCase()} account.`,
    transaction: newTx,
    folder: sanitizeFolder(targetFolder)
  });
});

app.delete('/api/admin/users/:username', (req, res) => {
  const userKey = findUserKeyByIdentifier(req.params.username);

  if (!userKey || !userFolders[userKey]) {
    return res.status(404).json({ success: false, message: 'User folder not found.' });
  }

  if (userKey === 'uriel') {
    return res.status(400).json({ success: false, message: 'Cannot delete the default uriel account.' });
  }

  delete userFolders[userKey];
  saveFolders(userFolders);

  return res.json({
    success: true,
    message: `User "${userKey}" deleted.`
  });
});

app.listen(PORT, '0.0.0.0', () => {
  const ip = getLocalIPv4();
  console.log('=====================================================');
  console.log('Personal Expense Tracker Server is running!');
  console.log(`Laptop Dashboard: http://localhost:${PORT}/Expense.html`);
  console.log(`Admin Portal:     http://localhost:${PORT}/admin.html`);
  console.log(`Phone GCash Page:   http://${ip}:${PORT}/gcash.html`);
  console.log(`Phone PayMaya Page: http://${ip}:${PORT}/paymaya.html`);
  console.log('Press Ctrl + C to stop the server.');
  console.log('=====================================================');
});