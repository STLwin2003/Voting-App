import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const endDate = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

  await prisma.electionSetting.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      title: 'Annual Tech & Campus Awards 2026',
      subtitle: 'Cast your verified vote securely. One vote per category.',
      isVotingOpen: true,
      showLiveResults: true,
      endDate,
      totalEligibleVoters: 500,
      adminPin: process.env.ADMIN_PIN || '1234',
    },
  });

  const existingCategories = await prisma.category.count();
  if (existingCategories === 0) {
    const president = await prisma.category.create({
      data: {
        title: 'Student Council President',
        description: 'Select the leader to represent the student body for the upcoming academic year.',
        maxVotesPerVoter: 1,
      },
    });

    const project = await prisma.category.create({
      data: {
        title: 'Best Innovation Project',
        description: 'Vote for the most impactful software or hardware project showcased this semester.',
        maxVotesPerVoter: 1,
      },
    });

    await prisma.candidate.createMany({
      data: [
        {
          categoryId: president.id,
          code: 'P-01',
          name: 'Kyaw Zin Htet',
          subtitle: 'Computer Science • Final Year',
          bio: 'Focused on expanding open lab hours, upgrading campus Wi-Fi, and monthly industry talks.',
          accentColor: '#4f46e5',
          votes: 0,
        },
        {
          categoryId: president.id,
          code: 'P-02',
          name: 'Su Myat Noe',
          subtitle: 'Software Engineering • 4th Year',
          bio: 'Advocating for transparent student club budgets and cross-department hackathons.',
          accentColor: '#0d9488',
          votes: 0,
        },
        {
          categoryId: project.id,
          code: 'I-01',
          name: 'SmartFlood AI',
          subtitle: 'Team HydroSense',
          bio: 'Real-time IoT water-level monitoring and SMS early-warning system powered by solar sensors.',
          accentColor: '#2563eb',
          votes: 0,
        },
        {
          categoryId: project.id,
          code: 'I-02',
          name: 'BurmaSign Translator',
          subtitle: 'Team AccessBridge',
          bio: 'Computer-vision app translating sign language gestures into Myanmar text in real time.',
          accentColor: '#7c3aed',
          votes: 0,
        },
      ],
    });
  }

  console.log('Database seeded successfully.');
}

main()
  .catch((err) => {
    console.error('Seed error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
