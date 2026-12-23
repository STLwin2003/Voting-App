import { Router } from 'express';
import {
  getElectionState,
  resetAllVotes,
  updateElectionSettings,
} from '../controllers/election.controller.js';

const router = Router();

router.get('/state', getElectionState);
router.patch('/settings', updateElectionSettings);
router.post('/reset-votes', resetAllVotes);

export default router;
