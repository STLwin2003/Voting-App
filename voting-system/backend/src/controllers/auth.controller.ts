import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../config/db.js';

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';

export async function verifyVoter(req: Request, res: Response) {
  const voterId = String(req.body?.voterId ?? '').trim().toUpperCase();
  const name = String(req.body?.name ?? '').trim();

  if (voterId.length < 3 || name.length < 2) {
    res.status(400).json({ message: 'Valid Voter ID and name are required.' });
    return;
  }

  const token = jwt.sign({ role: 'voter', voterId, name }, JWT_SECRET, {
    expiresIn: '12h',
  });

  res.json({
    voter: {
      voterId,
      name,
      loggedInAt: new Date().toISOString(),
    },
    token,
  });
}

export async function adminLogin(req: Request, res: Response) {
  try {
    const pin = String(req.body?.pin ?? '').trim();
    const settings = await prisma.electionSetting.findUnique({ where: { id: 1 } });
    const expectedPin = settings?.adminPin || process.env.ADMIN_PIN || '1234';

    if (pin !== expectedPin) {
      res.status(401).json({ message: 'Incorrect Admin PIN.' });
      return;
    }

    const token = jwt.sign({ role: 'admin' }, JWT_SECRET, { expiresIn: '8h' });
    res.json({ token });
  } catch (err) {
    console.error('adminLogin error:', err);
    res.status(500).json({ message: 'Admin authentication failed.' });
  }
}
