import { Request, Response } from 'express';
import { prisma } from '../config/db.js';

export async function buildElectionState() {
  let settings = await prisma.electionSetting.findUnique({ where: { id: 1 } });

  if (!settings) {
    settings = await prisma.electionSetting.create({
      data: {
        id: 1,
        endDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        adminPin: process.env.ADMIN_PIN || '1234',
      },
    });
  }

  const [categories, candidates, voteRecords] = await Promise.all([
    prisma.category.findMany({ orderBy: { createdAt: 'asc' } }),
    prisma.candidate.findMany({ orderBy: { createdAt: 'asc' } }),
    prisma.voteRecord.findMany({ orderBy: { timestamp: 'desc' } }),
  ]);

  return {
    settings: {
      title: settings.title,
      subtitle: settings.subtitle,
      isVotingOpen: settings.isVotingOpen,
      showLiveResults: settings.showLiveResults,
      endDate: settings.endDate.toISOString(),
      totalEligibleVoters: settings.totalEligibleVoters,
      adminPin: settings.adminPin,
    },
    categories: categories.map((c) => ({
      id: c.id,
      title: c.title,
      description: c.description,
      maxVotesPerVoter: c.maxVotesPerVoter,
    })),
    candidates: candidates.map((c) => ({
      id: c.id,
      categoryId: c.categoryId,
      code: c.code,
      name: c.name,
      subtitle: c.subtitle,
      bio: c.bio,
      avatarUrl: c.avatarUrl ?? undefined,
      accentColor: c.accentColor,
      votes: c.votes,
    })),
    voteRecords: voteRecords.map((r) => ({
      id: r.id,
      voterId: r.voterId,
      categoryId: r.categoryId,
      candidateId: r.candidateId,
      timestamp: r.timestamp.toISOString(),
    })),
  };
}

export async function getElectionState(_req: Request, res: Response) {
  try {
    const state = await buildElectionState();
    res.json(state);
  } catch (err) {
    console.error('getElectionState error:', err);
    res.status(500).json({ message: 'Failed to load election state.' });
  }
}

export async function updateElectionSettings(req: Request, res: Response) {
  try {
    const {
      title,
      subtitle,
      isVotingOpen,
      showLiveResults,
      endDate,
      totalEligibleVoters,
      adminPin,
    } = req.body;

    await prisma.electionSetting.upsert({
      where: { id: 1 },
      update: {
        ...(title !== undefined ? { title } : {}),
        ...(subtitle !== undefined ? { subtitle } : {}),
        ...(isVotingOpen !== undefined ? { isVotingOpen: Boolean(isVotingOpen) } : {}),
        ...(showLiveResults !== undefined ? { showLiveResults: Boolean(showLiveResults) } : {}),
        ...(endDate !== undefined ? { endDate: new Date(endDate) } : {}),
        ...(totalEligibleVoters !== undefined
          ? { totalEligibleVoters: Number(totalEligibleVoters) }
          : {}),
        ...(adminPin !== undefined ? { adminPin: String(adminPin) } : {}),
      },
      create: {
        id: 1,
        title: title ?? 'Annual Tech & Campus Awards 2026',
        subtitle: subtitle ?? 'Cast your verified vote securely. One vote per category.',
        isVotingOpen: isVotingOpen ?? true,
        showLiveResults: showLiveResults ?? true,
        endDate: endDate ? new Date(endDate) : new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        totalEligibleVoters: totalEligibleVoters ?? 500,
        adminPin: adminPin ?? process.env.ADMIN_PIN ?? '1234',
      },
    });

    const state = await buildElectionState();
    res.json(state);
  } catch (err) {
    console.error('updateElectionSettings error:', err);
    res.status(500).json({ message: 'Failed to update election settings.' });
  }
}

export async function resetAllVotes(_req: Request, res: Response) {
  try {
    await prisma.$transaction([
      prisma.voteRecord.deleteMany(),
      prisma.candidate.updateMany({ data: { votes: 0 } }),
    ]);

    const state = await buildElectionState();
    res.json(state);
  } catch (err) {
    console.error('resetAllVotes error:', err);
    res.status(500).json({ message: 'Failed to reset votes.' });
  }
}
