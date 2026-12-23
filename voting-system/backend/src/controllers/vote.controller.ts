import { Request, Response } from 'express';
import { prisma } from '../config/db.js';
import { buildElectionState } from './election.controller.js';

export async function castVote(req: Request, res: Response) {
  try {
    const voterId = String(req.body?.voterId ?? '').trim().toUpperCase();
    const categoryId = String(req.body?.categoryId ?? '').trim();
    const candidateId = String(req.body?.candidateId ?? '').trim();

    if (!voterId || !categoryId || !candidateId) {
      res.status(400).json({ message: 'voterId, categoryId, and candidateId are required.' });
      return;
    }

    const settings = await prisma.electionSetting.findUnique({ where: { id: 1 } });
    if (settings && !settings.isVotingOpen) {
      res.status(403).json({ message: 'Voting is currently closed.' });
      return;
    }

    const candidate = await prisma.candidate.findFirst({
      where: { id: candidateId, categoryId },
    });

    if (!candidate) {
      res.status(404).json({ message: 'Selected candidate was not found.' });
      return;
    }

    const existing = await prisma.voteRecord.findUnique({
      where: {
        voterId_categoryId: { voterId, categoryId },
      },
    });

    if (existing) {
      res.status(409).json({ message: 'You have already voted in this category.' });
      return;
    }

    const record = await prisma.$transaction(async (tx) => {
      const created = await tx.voteRecord.create({
        data: { voterId, categoryId, candidateId },
      });

      await tx.candidate.update({
        where: { id: candidateId },
        data: { votes: { increment: 1 } },
      });

      return created;
    });

    const state = await buildElectionState();
    res.status(201).json({
      state,
      record: {
        id: record.id,
        voterId: record.voterId,
        categoryId: record.categoryId,
        candidateId: record.candidateId,
        timestamp: record.timestamp.toISOString(),
      },
    });
  } catch (err) {
    console.error('castVote error:', err);
    res.status(500).json({ message: 'Unable to record vote.' });
  }
}
