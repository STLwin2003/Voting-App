import { Request, Response } from 'express';
import { prisma } from '../config/db.js';
import { buildElectionState } from './election.controller.js';

export async function addCategory(req: Request, res: Response) {
  try {
    const title = String(req.body?.title ?? '').trim();
    const description = String(req.body?.description ?? '').trim();

    if (!title) {
      res.status(400).json({ message: 'Category title is required.' });
      return;
    }

    await prisma.category.create({
      data: {
        title,
        description: description || 'Select your preferred candidate.',
        maxVotesPerVoter: 1,
      },
    });

    const state = await buildElectionState();
    res.status(201).json(state);
  } catch (err) {
    console.error('addCategory error:', err);
    res.status(500).json({ message: 'Failed to create category.' });
  }
}

export async function addCandidate(req: Request, res: Response) {
  try {
    const categoryId = String(req.body?.categoryId ?? '').trim();
    const code = String(req.body?.code ?? '').trim();
    const name = String(req.body?.name ?? '').trim();
    const subtitle = String(req.body?.subtitle ?? '').trim();
    const bio = String(req.body?.bio ?? '').trim();
    const avatarUrl = req.body?.avatarUrl ? String(req.body.avatarUrl).trim() : null;
    const accentColor = String(req.body?.accentColor ?? '#4f46e5').trim();

    if (!categoryId || !code || !name) {
      res.status(400).json({ message: 'categoryId, code, and name are required.' });
      return;
    }

    await prisma.candidate.create({
      data: {
        categoryId,
        code,
        name,
        subtitle: subtitle || 'Nominee',
        bio: bio || 'Official candidate.',
        avatarUrl,
        accentColor,
      },
    });

    const state = await buildElectionState();
    res.status(201).json(state);
  } catch (err) {
    console.error('addCandidate error:', err);
    res.status(500).json({ message: 'Failed to add candidate.' });
  }
}

export async function deleteCandidate(req: Request, res: Response) {
  try {
    const candidateId = String(req.params.id ?? '').trim();
    if (!candidateId) {
      res.status(400).json({ message: 'Candidate ID is required.' });
      return;
    }

    await prisma.candidate.delete({
      where: { id: candidateId },
    });

    const state = await buildElectionState();
    res.json(state);
  } catch (err) {
    console.error('deleteCandidate error:', err);
    res.status(500).json({ message: 'Failed to delete candidate.' });
  }
}
