import { Router } from 'express';
import {
  addCandidate,
  addCategory,
  deleteCandidate,
} from '../controllers/admin.controller.js';

const router = Router();

// Note: Add `requireAdmin` middleware from ../middlewares/auth.middleware.js
// once you wire JWT token storage on the frontend Admin login flow.
router.post('/candidates', addCandidate);
router.delete('/candidates/:id', deleteCandidate);
router.post('/categories', addCategory);

export default router;
