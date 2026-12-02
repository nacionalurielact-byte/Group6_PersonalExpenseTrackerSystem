const express = require('express');
const path = require('path');
const os = require('os');
const cors = require('cors');
const mysql = require('mysql2/promise');

const app = express();
const PORT = 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const ADMIN_USERNAME = 'admin123';
const ADMIN_PASSWORD = 'password12345';

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(PUBLIC_DIR));

const db = mysql.createPool({
  host: 'localhost',
  user: 'root',
  password: '',
  database: 'paytrack_db',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

const DEFAULT_CONTACTS = [
  { name: 'Marco Santos', number: '0917 555 0142' },
  { name: 'Bea Reyes', number: '0918 555 0189' },
  { name: 'Lia Cruz', number: '0995 555 0198' }
];

const WALLET_COLUMNS = {
  gcash: 'gcash_balance',
  maya: 'maya_balance',
  bdo: 'bdo_balance',
  paypal: 'paypal_balance'
};

function normalizeWallet(wallet) {
  const w = String(wallet || 'gcash').trim().toLowerCase();
  if (w === 'paymaya') return 'maya';
  return w;
}

async function seedDefaultContacts(userId) {
  const [existing] = await db.query('SELECT id FROM contacts WHERE user_id = ? LIMIT 1', [userId]);
  if (existing.length === 0) {
    for (const c of DEFAULT_CONTACTS) {
      await db.query('INSERT INTO contacts (user_id, name, number) VALUES (?, ?, ?)', [userId, c.name, c.number]);
    }
  }
}

async function findUserRow(identifier) {
  const cleanId = String(identifier || '').trim().toLowerCase();
  if (!cleanId) return null;

  const [rows] = await db.query(
    'SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(gmail) = ? LIMIT 1',
    [cleanId, cleanId]
  );
  return rows[0] || null;
}

async function getUserFolderData(identifier) {
  const u = await findUserRow(identifier);
  if (!u) return null;

  await seedDefaultContacts(u.id);

  const [contactRows] = await db.query(
    'SELECT id, name, number FROM contacts WHERE user_id = ? ORDER BY id DESC',
    [u.id]
  );

  const [txRows] = await db.query(
    'SELECT id, title, amount, wallet, type, icon, timestamp FROM transactions WHERE user_id = ? ORDER BY id DESC',
    [u.id]
  );

  return {
    id: u.id,
    name: u.name,
    username: u.username,
    gmail: u.gmail,
    isDarkMode: Boolean(u.is_dark_mode),
    balances: {
      gcash: Number(u.gcash_balance),
      maya: Number(u.maya_balance),
      bdo: Number(u.bdo_balance),
      paypal: Number(u.paypal_balance)
    },
    contacts: contactRows,
    transactions: txRows.map((t) => ({
      ...t,
      amount: Number(t.amount)
    }))
  };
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

app.post('/api/auth/signup', async (req, res) => {
  try {
    const { name, username, gmail, password } = req.body || {};
    const cleanUser = String(username || '').trim().toLowerCase();

    if (!cleanUser || !password) {
      return res.status(400).json({ success: false, message: 'Username and password are required.' });
    }

    if (cleanUser === ADMIN_USERNAME) {
      return res.status(409).json({ success: false, message: 'That username is reserved for admin.' });
    }

    const resolvedGmail = String(gmail || `${cleanUser}@gmail.com`).trim().toLowerCase();
    const resolvedName = String(name || cleanUser).trim();

    const [existing] = await db.query(
      'SELECT id FROM users WHERE LOWER(username) = ? OR LOWER(gmail) = ? LIMIT 1',
      [cleanUser, resolvedGmail]
    );

    if (existing.length > 0) {
      return res.status(409).json({ success: false, message: 'User already exists. Please log in.' });
    }

    const [insertResult] = await db.query(
      `INSERT INTO users (name, username, gmail, password, is_dark_mode, gcash_balance, maya_balance, bdo_balance, paypal_balance)
       VALUES (?, ?, ?, ?, FALSE, 10000.00, 5000.00, 25000.00, 500.00)`,
      [resolvedName, cleanUser, resolvedGmail, String(password)]
    );

    await seedDefaultContacts(insertResult.insertId);
    const folder = await getUserFolderData(cleanUser);
    return res.json({ success: true, folder });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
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

    const user = await findUserRow(loginId);
    if (!user) {
      return res.status(404).json({ success: false, message: `No user account found for "${String(loginId).trim()}".` });
    }

    if (user.password !== String(password)) {
      return res.status(401).json({ success: false, message: 'Incorrect password.' });
    }

    const folder = await getUserFolderData(user.username);
    return res.json({ success: true, isAdmin: false, folder });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/api/user/:username', async (req, res) => {
  try {
    const folder = await getUserFolderData(req.params.username);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    return res.json({ success: true, folder });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/user/:username/contacts', async (req, res) => {
  try {
    const folder = await getUserFolderData(req.params.username);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const name = String(req.body?.name || '').trim();
    const number = String(req.body?.number || '').trim() || '0917 000 0000';
    if (!name) {
      return res.status(400).json({ success: false, message: 'Contact name is required.' });
    }

    await db.query('INSERT INTO contacts (user_id, name, number) VALUES (?, ?, ?)', [folder.id, name, number]);
    const updatedFolder = await getUserFolderData(folder.username);
    return res.json({ success: true, folder: updatedFolder });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/user/:username/contacts/:idOrIndex', async (req, res) => {
  try {
    const folder = await getUserFolderData(req.params.username);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const raw = Number(req.params.idOrIndex);
    if (Number.isNaN(raw)) {
      return res.status(400).json({ success: false, message: 'Invalid contact identifier.' });
    }

    const byId = folder.contacts.find((c) => Number(c.id) === raw);
    const byIndex = folder.contacts[raw];
    const target = byId || byIndex;

    if (!target) {
      return res.status(404).json({ success: false, message: 'Contact not found.' });
    }

    await db.query('DELETE FROM contacts WHERE id = ? AND user_id = ?', [target.id, folder.id]);
    const updatedFolder = await getUserFolderData(folder.username);
    return res.json({ success: true, message: 'Contact deleted.', folder: updatedFolder });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.patch('/api/user/:username/settings', async (req, res) => {
  try {
    const folder = await getUserFolderData(req.params.username);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const newName = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim() : null;
    const isDarkMode = typeof req.body?.isDarkMode === 'boolean' ? req.body.isDarkMode : null;

    if (newName) {
      await db.query('UPDATE users SET name = ? WHERE id = ?', [newName, folder.id]);
    }
    if (isDarkMode !== null) {
      await db.query('UPDATE users SET is_dark_mode = ? WHERE id = ?', [isDarkMode, folder.id]);
    }

    const updatedFolder = await getUserFolderData(folder.username);
    return res.json({ success: true, folder: updatedFolder });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/user/:username/transactions/:id', async (req, res) => {
  try {
    const folder = await getUserFolderData(req.params.username);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const txId = Number(req.params.id);
    const [result] = await db.query('DELETE FROM transactions WHERE id = ? AND user_id = ?', [txId, folder.id]);

    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, message: 'Transaction not found.' });
    }

    const updatedFolder = await getUserFolderData(folder.username);
    return res.json({ success: true, message: 'Transaction deleted.', folder: updatedFolder });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/purchase', async (req, res) => {
  try {
    const { username, item, title, price, amount, wallet, icon } = req.body || {};
    const folder = await getUserFolderData(username || 'uriel');

    if (!folder) {
      return res.status(404).json({ success: false, message: `User "${String(username || 'uriel')}" not found.` });
    }

    const itemName = String(item || title || 'Expense').trim();
    const cost = Number(price !== undefined ? price : amount);
    const selectedWallet = normalizeWallet(wallet);
    const column = WALLET_COLUMNS[selectedWallet];

    if (!itemName || Number.isNaN(cost) || cost <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid item or amount.' });
    }

    if (!column) {
      return res.status(400).json({ success: false, message: `Invalid wallet "${selectedWallet}".` });
    }

    const currentBalance = folder.balances[selectedWallet];
    if (currentBalance < cost) {
      return res.status(400).json({
        success: false,
        message: `Insufficient balance in ${selectedWallet.toUpperCase()} (₱${currentBalance.toFixed(2)}).`
      });
    }

    const roundedCost = Number(cost.toFixed(2));
    await db.query(`UPDATE users SET ${column} = ROUND(${column} - ?, 2) WHERE id = ?`, [roundedCost, folder.id]);

    const txId = Date.now();
    const timestamp = new Date().toLocaleString();
    const txIcon = icon || 'fa-bag-shopping';

    await db.query(
      `INSERT INTO transactions (id, user_id, title, amount, wallet, type, icon, timestamp)
       VALUES (?, ?, ?, ?, ?, 'expense', ?, ?)`,
      [txId, folder.id, itemName, roundedCost, selectedWallet, txIcon, timestamp]
    );

    const updatedFolder = await getUserFolderData(folder.username);
    const newTx = {
      id: txId,
      title: itemName,
      amount: roundedCost,
      wallet: selectedWallet,
      type: 'expense',
      icon: txIcon,
      timestamp
    };

    console.log(`[PURCHASE] User: ${folder.username} | ${itemName} | -₱${roundedCost.toFixed(2)} (${selectedWallet})`);

    return res.json({
      success: true,
      message: `Paid ₱${roundedCost.toFixed(2)} for ${itemName} via ${selectedWallet.toUpperCase()}.`,
      transaction: newTx,
      folder: updatedFolder
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/api/admin/users', async (req, res) => {
  try {
    const [users] = await db.query('SELECT username FROM users ORDER BY id ASC');
    const usersList = [];
    for (const u of users) {
      const folder = await getUserFolderData(u.username);
      if (folder) usersList.push(folder);
    }
    return res.json({ success: true, users: usersList });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/admin/send-money', async (req, res) => {
  try {
    const { identifier, username, wallet, amount, note } = req.body || {};
    const folder = await getUserFolderData(identifier || username);

    if (!folder) {
      return res.status(404).json({ success: false, message: 'Recipient user not found.' });
    }

    const selectedWallet = normalizeWallet(wallet);
    const column = WALLET_COLUMNS[selectedWallet];
    const creditAmount = Number(amount);
    const transferNote = String(note || 'External Deposit Transfer').trim() || 'External Deposit Transfer';

    if (!column) {
      return res.status(400).json({ success: false, message: `Invalid wallet "${selectedWallet}".` });
    }

    if (Number.isNaN(creditAmount) || creditAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Amount must be greater than 0.' });
    }

    const roundedAmount = Number(creditAmount.toFixed(2));
    await db.query(`UPDATE users SET ${column} = ROUND(${column} + ?, 2) WHERE id = ?`, [roundedAmount, folder.id]);

    const txId = Date.now();
    const timestamp = new Date().toLocaleString();

    await db.query(
      `INSERT INTO transactions (id, user_id, title, amount, wallet, type, icon, timestamp)
       VALUES (?, ?, ?, ?, ?, 'deposit', 'fa-paper-plane', ?)`,
      [txId, folder.id, transferNote, roundedAmount, selectedWallet, timestamp]
    );

    const updatedFolder = await getUserFolderData(folder.username);
    const newTx = {
      id: txId,
      title: transferNote,
      amount: roundedAmount,
      wallet: selectedWallet,
      type: 'deposit',
      icon: 'fa-paper-plane',
      timestamp
    };

    console.log(`[ADMIN TRANSFER] User: ${folder.username} | +₱${roundedAmount.toFixed(2)} (${selectedWallet}) | ${transferNote}`);

    return res.json({
      success: true,
      username: folder.username,
      message: `Sent ₱${roundedAmount.toFixed(2)} to ${folder.username}'s ${selectedWallet.toUpperCase()} account.`,
      transaction: newTx,
      folder: updatedFolder
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/admin/users/:username', async (req, res) => {
  try {
    const folder = await getUserFolderData(req.params.username);
    if (!folder) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    if (String(folder.username).toLowerCase() === 'uriel') {
      return res.status(400).json({ success: false, message: 'Cannot delete the default uriel account.' });
    }

    await db.query('DELETE FROM users WHERE id = ?', [folder.id]);
    return res.json({
      success: true,
      message: `User "${folder.username}" deleted.`
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  const ip = getLocalIPv4();
  console.log('=====================================================');
  console.log('Personal Expense Tracker (MySQL) Server is running!');
  console.log(`Laptop Dashboard: http://localhost:${PORT}/Expense.html`);
  console.log(`Admin Portal:     http://localhost:${PORT}/admin.html`);
  console.log(`Phone GCash Page:   http://${ip}:${PORT}/gcash.html`);
  console.log(`Phone PayMaya Page: http://${ip}:${PORT}/paymaya.html`);
  console.log('Press Ctrl + C to stop the server.');
  console.log('=====================================================');
});