import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';

export interface AuthenticatedRequest extends Request {
  user?: {
    role: 'admin' | 'voter';
    voterId?: string;
  };
}

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ message: 'Missing or invalid authorization token.' });
    return;
  }

  const token = authHeader.slice(7);
  try {
    const payload = jwt.verify(token, JWT_SECRET) as { role?: string };
    if (payload.role !== 'admin') {
      res.status(403).json({ message: 'Admin privileges required.' });
      return;
    }
    req.user = { role: 'admin' };
    next();
  } catch {
    res.status(401).json({ message: 'Expired or invalid token.' });
  }
}
