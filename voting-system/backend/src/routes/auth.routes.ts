import { Router } from 'express';
import { adminLogin, verifyVoter } from '../controllers/auth.controller.js';

const router = Router();

router.post('/verify-voter', verifyVoter);
router.post('/admin-login', adminLogin);

export default router;
