import crypto from 'node:crypto';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { validateConditionalLogic, remapConditionalLogicIds } from '../lib/surveyConditionalLogic.mjs';
import { VALID_QUESTION_TYPES } from '../lib/surveyQuestionTypes.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(__dirname, '..');

function loadEnv() {
  if (process.env.DOTENV_CONFIG_PATH) {
    const abs = path.isAbsolute(process.env.DOTENV_CONFIG_PATH)
      ? process.env.DOTENV_CONFIG_PATH
      : path.join(serverRoot, process.env.DOTENV_CONFIG_PATH);
    if (existsSync(abs)) {
      dotenv.config({ path: abs, override: false });
    }
    return;
  }

  for (const rel of ['.env.production.local', '.env.local', '.env']) {
    const abs = path.join(serverRoot, rel);
    if (existsSync(abs)) {
      dotenv.config({ path: abs, override: false });
    }
  }
}

loadEnv();

const DRY_RUN = process.argv.includes('--dry-run');
const SEED_OWNER_EMAIL = (process.env.SEED_OWNER_EMAIL || '').trim().toLowerCase();
const DAY_MS = 24 * 60 * 60 * 1000;
const daysFromNow = (days) => new Date(Date.now() + days * DAY_MS);

const CREATOR_PROFILES = [
  { key: 'research', firstName: 'Nimukama', lastName: 'Research', email: 'research@nimukamafarm.ug', phone: '+256700300001' },
  { key: 'insights', firstName: 'Kampala', lastName: 'Pulse', email: 'insights@kampalapulse.ug', phone: '+256700300002' },
  { key: 'community', firstName: 'DelipuCash', lastName: 'Community', email: 'community@delipucash.ug', phone: '+256700300003' },
];

const RESPONDENT_PROFILES = [
  { firstName: 'Grace', lastName: 'Namukasa', email: 'respondent1@seed.delipucash.ug', phone: '+256700400001' },
  { firstName: 'Samuel', lastName: 'Okello', email: 'respondent2@seed.delipucash.ug', phone: '+256700400002' },
  { firstName: 'Prossy', lastName: 'Atuhaire', email: 'respondent3@seed.delipucash.ug', phone: '+256700400003' },
  { firstName: 'Ivan', lastName: 'Mugisha', email: 'respondent4@seed.delipucash.ug', phone: '+256700400004' },
  { firstName: 'Fiona', lastName: 'Nalwoga', email: 'respondent5@seed.delipucash.ug', phone: '+256700400005' },
  { firstName: 'David', lastName: 'Ssemakula', email: 'respondent6@seed.delipucash.ug', phone: '+256700400006' },
  { firstName: 'Joy', lastName: 'Akello', email: 'respondent7@seed.delipucash.ug', phone: '+256700400007' },
  { firstName: 'Peter', lastName: 'Tumwine', email: 'respondent8@seed.delipucash.ug', phone: '+256700400008' },
  { firstName: 'Rebecca', lastName: 'Babirye', email: 'respondent9@seed.delipucash.ug', phone: '+256700400009' },
  { firstName: 'Moses', lastName: 'Kato', email: 'respondent10@seed.delipucash.ug', phone: '+256700400010' },
];

const SURVEY_SPECS = [
  {
    title: 'Uganda Digital Finance & Mobile Money Habits',
    description: 'Share how you send, save, and pay with mobile money each week to help improve digital finance rewards.',
    ownerKey: 'research',
    startDays: -3,
    endDays: 21,
    rewardAmount: 2000,
    maxResponses: 150,
    questions: [
      { clientId: 'df_q1', text: 'Which mobile money network do you use most?', type: 'radio', options: ['MTN MoMo', 'Airtel Money', 'Both equally', 'None'], required: true },
      {
        clientId: 'df_q2',
        text: 'Which services do you use monthly?',
        type: 'checkbox',
        options: ['P2P Transfers', 'Bill Payments', 'Merchant Pay', 'Savings', 'Loans'],
        required: true,
        conditionalLogic: { logicType: 'all', rules: [{ sourceQuestionId: 'df_q1', operator: 'not_equals', value: 'None' }] },
      },
      { clientId: 'df_q3', text: 'Estimated weekly mobile money spend (UGX)?', type: 'number', placeholder: 'Enter 0 to 500000', minValue: 0, maxValue: 500000, required: true },
      { clientId: 'df_q4', text: 'Would you try instant cash-out rewards for surveys?', type: 'boolean', required: true },
      {
        clientId: 'df_q5',
        text: 'What feature would make cash-outs smoother?',
        type: 'paragraph',
        placeholder: 'Share your ideas...',
        required: false,
        conditionalLogic: { logicType: 'all', rules: [{ sourceQuestionId: 'df_q4', operator: 'equals', value: 'true' }] },
      },
    ],
    responseCount: 0,
  },
  {
    title: 'Daily Commute & Urban Mobility Pulse',
    description: 'Quick check-in on daily transit reliability, departure times, and commuter satisfaction.',
    ownerKey: 'insights',
    startDays: -2,
    endDays: 18,
    rewardAmount: 2000,
    maxResponses: 100,
    questions: [
      { clientId: 'cm_q1', text: 'Primary mode of daily transport?', type: 'radio', options: ['Boda-boda', 'Taxi / Matatu', 'Private car', 'Walking', 'Bus'], required: true },
      { clientId: 'cm_q2', text: 'How likely are you to recommend public transport in your area? (1-10 NPS)', type: 'rating', minValue: 1, maxValue: 10, required: true },
      { clientId: 'cm_q3', text: 'Typical morning departure time?', type: 'time', required: false },
      { clientId: 'cm_q4', text: 'Biggest daily commute challenge?', type: 'text', placeholder: 'e.g., Traffic delays at roundabouts', required: false },
    ],
    responseCount: 0,
  },
  {
    title: 'Youth Tech & Internet Connectivity Survey',
    description: 'Tell us about your primary device, mobile data reliability, and everyday connectivity limits.',
    ownerKey: 'community',
    startDays: -1,
    endDays: 25,
    rewardAmount: 2000,
    maxResponses: 200,
    questions: [
      { clientId: 'yt_q1', text: 'Primary device for accessing DelipuCash?', type: 'dropdown', options: ['Android phone', 'iPhone', 'Tablet', 'Laptop'], required: true },
      { clientId: 'yt_q2', text: 'Rate your daily mobile data reliability (1-5)', type: 'rating', minValue: 1, maxValue: 5, required: true },
      { clientId: 'yt_q3', text: 'Do you use Wi-Fi at home or work?', type: 'boolean', required: true },
      {
        clientId: 'yt_q4',
        text: 'What limits your mobile data usage most?',
        type: 'checkbox',
        options: ['Bundle cost', 'Weak signal', 'Battery drain', 'Slow speeds'],
        required: false,
        conditionalLogic: { logicType: 'all', rules: [{ sourceQuestionId: 'yt_q3', operator: 'equals', value: 'false' }] },
      },
    ],
    responseCount: 0,
  },
  {
    title: 'Agri-Market Prices & Farm Produce Feedback',
    description: 'Help local growers track weekly produce shopping frequency, freshness gaps, and market spend.',
    ownerKey: 'research',
    startDays: -4,
    endDays: 14,
    rewardAmount: 2000,
    maxResponses: 80,
    questions: [
      { clientId: 'ag_q1', text: 'How often do you buy fresh farm produce weekly?', type: 'radio', options: ['Daily', '2-3 times', 'Once a week', 'Less often'], required: true },
      { clientId: 'ag_q2', text: 'When did you last visit a local market?', type: 'date', required: true },
      { clientId: 'ag_q3', text: 'Weekly spend on fresh produce (UGX)?', type: 'number', placeholder: 'Enter 0 to 200000', minValue: 0, maxValue: 200000, required: true },
      { clientId: 'ag_q4', text: 'Which farm products are hardest to source fresh?', type: 'paragraph', placeholder: 'List vegetables, fruits, or dairy items', required: false },
    ],
    responseCount: 0,
  },
  {
    title: 'DelipuCash Q1 2027 Community Feedback',
    description: 'Quarterly feedback survey measuring member satisfaction, top features, and referral intent.',
    ownerKey: 'owner',
    startDays: -7,
    endDays: 21,
    rewardAmount: 2000,
    maxResponses: 50,
    questions: [
      { clientId: 'cf_q1', text: 'Overall satisfaction with DelipuCash?', type: 'rating', minValue: 1, maxValue: 5, required: true },
      { clientId: 'cf_q2', text: 'Which features do you use most?', type: 'checkbox', options: ['Paid Surveys', 'Video Feed', 'Q&A Rewards', 'Instant Cashout'], required: true },
      { clientId: 'cf_q3', text: 'Would you invite a friend this month?', type: 'boolean', required: true },
      { clientId: 'cf_q4', text: 'One improvement you want next?', type: 'text', placeholder: 'Short suggestion', required: false },
    ],
    responseCount: 10,
    buildAnswers: (questions, i) => ({
      [questions[0].id]: [5, 4, 5, 3, 4, 5, 4, 5, 3, 4][i % 10],
      [questions[1].id]: [
        ['Paid Surveys', 'Instant Cashout'],
        ['Video Feed', 'Q&A Rewards'],
        ['Paid Surveys', 'Video Feed', 'Instant Cashout'],
        ['Q&A Rewards'],
        ['Paid Surveys', 'Q&A Rewards'],
        ['Video Feed', 'Instant Cashout'],
        ['Paid Surveys'],
        ['Paid Surveys', 'Video Feed'],
        ['Q&A Rewards', 'Instant Cashout'],
        ['Paid Surveys', 'Instant Cashout'],
      ][i % 10],
      [questions[2].id]: i % 4 !== 3 ? 'true' : 'false',
      [questions[3].id]: [
        'More weekly surveys',
        'Dark mode polish',
        'Faster Airtel alerts',
        'Lower cashout minimum',
        'Short video captions',
        'Weekly leaderboard',
        'Save draft reminders',
        'Bonus referral streaks',
        'More agriculture polls',
        'Offline sync banner',
      ][i % 10],
    }),
  },
  {
    title: 'Mobile Rewards Payout Experience Audit',
    description: 'Audit of payout channel preference, transfer speed satisfaction, and confirmation clarity.',
    ownerKey: 'owner',
    startDays: -6,
    endDays: 15,
    rewardAmount: 2000,
    maxResponses: 40,
    questions: [
      { clientId: 'po_q1', text: 'Preferred payout channel?', type: 'radio', options: ['MTN MoMo', 'Airtel Money', 'Airtime'], required: true },
      { clientId: 'po_q2', text: 'Rate payout speed and clarity (1-5)', type: 'rating', minValue: 1, maxValue: 5, required: true },
      { clientId: 'po_q3', text: 'Share any feedback on payout confirmations.', type: 'paragraph', required: false },
    ],
    responseCount: 6,
    buildAnswers: (questions, i) => ({
      [questions[0].id]: ['MTN MoMo', 'Airtel Money', 'MTN MoMo', 'Airtime', 'MTN MoMo', 'Airtel Money'][i % 6],
      [questions[1].id]: [5, 4, 5, 4, 3, 5][i % 6],
      [questions[2].id]: [
        'SMS arrived within a minute.',
        'Clear receipt summary in transactions.',
        'Smooth experience on MTN.',
        'Airtime top-up was instant.',
        'Would like push alert timing shown.',
        'Easy to confirm balance change.',
      ][i % 6],
    }),
  },
  {
    title: 'Solar Power Adoption Across Households',
    description: 'Upcoming study on home solar lighting, backup battery needs, and financing preferences.',
    ownerKey: 'research',
    startDays: 3,
    endDays: 33,
    rewardAmount: 2000,
    maxResponses: 120,
    questions: [
      { clientId: 'sp_q1', text: 'Do you currently use solar power at home?', type: 'boolean', required: true },
      { clientId: 'sp_q2', text: 'Preferred payment plan for solar kits?', type: 'radio', options: ['Pay-as-you-go', 'Monthly installment', 'One-time purchase'], required: true },
      { clientId: 'sp_q3', text: 'Monthly electricity or kerosene budget (UGX)?', type: 'number', minValue: 0, maxValue: 500000, required: true },
    ],
    responseCount: 0,
  },
  {
    title: 'Kampala Street Food & Hygiene Preferences',
    description: 'Upcoming consumer pulse on vendor cleanliness, favorite meals, and cashless ordering.',
    ownerKey: 'insights',
    startDays: 7,
    endDays: 37,
    rewardAmount: 2000,
    maxResponses: 100,
    questions: [
      { clientId: 'sf_q1', text: 'How often do you buy street food?', type: 'radio', options: ['Daily', '2-4 times a week', 'Rarely', 'Never'], required: true },
      { clientId: 'sf_q2', text: 'Most important hygiene factor?', type: 'checkbox', options: ['Clean water', 'Covered food', 'Gloves/tongs', 'Tidy counter'], required: true },
      { clientId: 'sf_q3', text: 'Would you pay via QR code?', type: 'boolean', required: true },
    ],
    responseCount: 0,
  },
  {
    title: 'University Student Financial Literacy Study',
    description: 'Upcoming research on student budgeting tools, savings habits, and side-income streams.',
    ownerKey: 'community',
    startDays: 12,
    endDays: 42,
    rewardAmount: 2000,
    maxResponses: 150,
    questions: [
      { clientId: 'fl_q1', text: 'How do you track monthly expenses?', type: 'dropdown', options: ['Mobile app', 'Notebook', 'Spreadsheet', 'Do not track'], required: true },
      { clientId: 'fl_q2', text: 'Confidence managing a semester budget (1-5)?', type: 'rating', minValue: 1, maxValue: 5, required: true },
      { clientId: 'fl_q3', text: 'Topics you want workshops on?', type: 'text', required: false },
    ],
    responseCount: 0,
  },
  {
    title: '2026 Holiday Shopping & E-Commerce Trends',
    description: 'Completed study capturing festive shopping budgets, delivery speed expectations, and payment choices.',
    ownerKey: 'insights',
    startDays: -35,
    endDays: -3,
    rewardAmount: 2000,
    maxResponses: 100,
    questions: [
      { clientId: 'hs_q1', text: 'Where did you do most holiday shopping?', type: 'radio', options: ['Local market', 'Supermarket', 'Online store', 'Social media'], required: true },
      { clientId: 'hs_q2', text: 'Rate delivery speed satisfaction (1-5)', type: 'rating', minValue: 1, maxValue: 5, required: true },
      { clientId: 'hs_q3', text: 'Did you shop with mobile money?', type: 'boolean', required: true },
    ],
    responseCount: 8,
    buildAnswers: (questions, i) => ({
      [questions[0].id]: ['Local market', 'Online store', 'Supermarket', 'Social media', 'Local market', 'Online store', 'Supermarket', 'Online store'][i % 8],
      [questions[1].id]: [4, 5, 4, 3, 5, 4, 4, 5][i % 8],
      [questions[2].id]: i % 3 !== 2 ? 'true' : 'false',
    }),
  },
  {
    title: 'Healthcare Access & Clinic Wait-Time Review',
    description: 'Completed snapshot of neighborhood clinic wait times, medicine availability, and appointment booking.',
    ownerKey: 'research',
    startDays: -40,
    endDays: -8,
    rewardAmount: 2000,
    maxResponses: 80,
    questions: [
      { clientId: 'hc_q1', text: 'Average clinic wait time?', type: 'radio', options: ['Under 30 min', '30-60 min', '1-2 hours', 'Over 2 hours'], required: true },
      { clientId: 'hc_q2', text: 'Rate overall care quality (1-5)', type: 'rating', minValue: 1, maxValue: 5, required: true },
      { clientId: 'hc_q3', text: 'Which services needed improvement?', type: 'checkbox', options: ['Pharmacy stock', 'Booking speed', 'Lab turnaround', 'Clear fees'], required: true },
    ],
    responseCount: 7,
    buildAnswers: (questions, i) => ({
      [questions[0].id]: ['Under 30 min', '30-60 min', '1-2 hours', '30-60 min', 'Over 2 hours', '30-60 min', '1-2 hours'][i % 7],
      [questions[1].id]: [5, 4, 3, 4, 3, 5, 4][i % 7],
      [questions[2].id]: [
        ['Booking speed'],
        ['Pharmacy stock', 'Clear fees'],
        ['Lab turnaround'],
        ['Booking speed', 'Clear fees'],
        ['Pharmacy stock', 'Lab turnaround'],
        ['Clear fees'],
        ['Booking speed', 'Pharmacy stock'],
      ][i % 7],
    }),
  },
  {
    title: 'Clean Water & Sanitation Neighborhood Check',
    description: 'Completed community check on water reliability, storage practices, and maintenance response times.',
    ownerKey: 'community',
    startDays: -45,
    endDays: -15,
    rewardAmount: 2000,
    maxResponses: 60,
    questions: [
      { clientId: 'cw_q1', text: 'Primary household water source?', type: 'dropdown', options: ['Piped tap', 'Borehole', 'Public standpipe', 'Protected spring'], required: true },
      { clientId: 'cw_q2', text: 'Rate water supply reliability (1-5)', type: 'rating', minValue: 1, maxValue: 5, required: true },
      { clientId: 'cw_q3', text: 'Any interruptions in the last month?', type: 'boolean', required: true },
    ],
    responseCount: 6,
    buildAnswers: (questions, i) => ({
      [questions[0].id]: ['Piped tap', 'Borehole', 'Piped tap', 'Public standpipe', 'Protected spring', 'Piped tap'][i % 6],
      [questions[1].id]: [5, 4, 3, 4, 4, 5][i % 6],
      [questions[2].id]: i % 2 === 0 ? 'false' : 'true',
    }),
  },
];

async function randomBcryptHash() {
  const secret = crypto.randomBytes(24).toString('base64url');
  return bcrypt.hash(secret, 10);
}

async function upsertUser(prisma, profile) {
  const existing = await prisma.appUser.findFirst({
    where: { email: profile.email },
    select: { id: true, email: true, firstName: true, lastName: true },
  });
  if (existing) return { user: existing, created: false };

  const user = await prisma.appUser.create({
    data: {
      email: profile.email,
      firstName: profile.firstName,
      lastName: profile.lastName,
      phone: profile.phone,
      password: await randomBcryptHash(),
      role: 'USER',
      followersCount: 0,
      followingCount: 0,
    },
    select: { id: true, email: true, firstName: true, lastName: true },
  });
  return { user, created: true };
}

const CHOICE_TYPES = new Set(['radio', 'checkbox', 'dropdown']);
const VALID_OWNER_KEYS = new Set(['owner', ...CREATOR_PROFILES.map((p) => p.key)]);

export function validateAllSpecs() {
  for (const spec of SURVEY_SPECS) {
    if (!VALID_OWNER_KEYS.has(spec.ownerKey)) {
      throw new Error(`Invalid ownerKey "${spec.ownerKey}" in "${spec.title}"`);
    }
    if (spec.startDays >= spec.endDays) {
      throw new Error(`Invalid date window in "${spec.title}"`);
    }
    if (spec.responseCount > RESPONDENT_PROFILES.length) {
      throw new Error(`responseCount exceeds respondent pool in "${spec.title}"`);
    }
    for (const q of spec.questions) {
      if (!VALID_QUESTION_TYPES.includes(q.type)) {
        throw new Error(`Invalid question type "${q.type}" in "${spec.title}"`);
      }
      if (CHOICE_TYPES.has(q.type) && (!Array.isArray(q.options) || q.options.length < 2)) {
        throw new Error(`Choice question "${q.clientId}" in "${spec.title}" needs >= 2 options`);
      }
    }
    const errors = validateConditionalLogic(
      spec.questions.map((q) => ({ id: q.clientId, conditionalLogic: q.conditionalLogic ?? null })),
    );
    if (errors.length > 0) {
      throw new Error(`Invalid conditional logic in "${spec.title}": ${JSON.stringify(errors)}`);
    }
  }
}

export { SURVEY_SPECS, CREATOR_PROFILES, RESPONDENT_PROFILES };

async function main() {
  validateAllSpecs();

  if (!SEED_OWNER_EMAIL) {
    console.error('ERROR: SEED_OWNER_EMAIL is required.');
    process.exit(1);
  }

  const connectionString = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('ERROR: DATABASE_URL or DIRECT_DATABASE_URL is required.');
    process.exit(1);
  }

  const pool = new pg.Pool({ connectionString, max: 3 });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  try {
    console.log(`Mode: ${DRY_RUN ? 'DRY RUN' : 'LIVE'}`);
    console.log(`Seed owner email: ${SEED_OWNER_EMAIL}`);

    const owner = await prisma.appUser.findFirst({
      where: { email: { equals: SEED_OWNER_EMAIL, mode: 'insensitive' } },
      select: { id: true, email: true },
    });
    if (!owner) {
      if (DRY_RUN) {
        console.log(`WARN: Owner account ${SEED_OWNER_EMAIL} not found yet.`);
      } else {
        throw new Error(`Owner account ${SEED_OWNER_EMAIL} not found.`);
      }
    }

    const existingTitles = new Set(
      (
        await prisma.survey.findMany({
          where: { title: { in: SURVEY_SPECS.map((s) => s.title) } },
          select: { title: true },
        })
      ).map((s) => s.title),
    );

    if (DRY_RUN) {
      console.log(`Would ensure ${CREATOR_PROFILES.length} creators and ${RESPONDENT_PROFILES.length} respondents.`);
      for (const spec of SURVEY_SPECS) {
        const status = spec.startDays > 0 ? 'upcoming' : spec.endDays < 0 ? 'completed' : 'running';
        console.log(
          `  ${existingTitles.has(spec.title) ? 'REUSE' : 'CREATE'} [${status}] "${spec.title}" owner=${spec.ownerKey} q=${spec.questions.length} resp=${spec.responseCount}`,
        );
      }
      return;
    }

    const creatorByKey = new Map();
    let usersCreated = 0;
    for (const profile of CREATOR_PROFILES) {
      const { user, created } = await upsertUser(prisma, profile);
      creatorByKey.set(profile.key, user);
      if (created) usersCreated += 1;
    }
    creatorByKey.set('owner', owner);

    const respondents = [];
    for (const profile of RESPONDENT_PROFILES) {
      const { user, created } = await upsertUser(prisma, profile);
      respondents.push(user);
      if (created) usersCreated += 1;
    }
    console.log(`Synthetic users ensured: ${usersCreated} created.`);

    let surveysCreated = 0;
    let surveysReused = 0;
    let responsesCreated = 0;

    for (const spec of SURVEY_SPECS) {
      const creator = creatorByKey.get(spec.ownerKey);
      if (!creator) {
        throw new Error(`Missing creator for key "${spec.ownerKey}"`);
      }

      let survey = await prisma.survey.findFirst({
        where: { title: spec.title },
        include: {
          uploads: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        },
      });

      if (!survey) {
        const startDate = daysFromNow(spec.startDays);
        const endDate = daysFromNow(spec.endDays);
        const baseMs = Date.now() - 60_000;

        survey = await prisma.$transaction(async (tx) => {
          const createdSurvey = await tx.survey.create({
            data: {
              title: spec.title,
              description: spec.description,
              userId: creator.id,
              rewardAmount: spec.rewardAmount,
              maxResponses: spec.maxResponses,
              startDate,
              endDate,
              responsesSubmitted: 0,
            },
          });

          const idMap = new Map();
          const uploads = [];
          for (let i = 0; i < spec.questions.length; i += 1) {
            const q = spec.questions[i];
            const row = await tx.uploadSurvey.create({
              data: {
                text: q.text,
                type: q.type,
                options: JSON.stringify(q.options || []),
                placeholder: q.placeholder || '',
                minValue: q.minValue ?? null,
                maxValue: q.maxValue ?? null,
                required: q.required ?? true,
                conditionalLogic: null,
                userId: creator.id,
                surveyId: createdSurvey.id,
                createdAt: new Date(baseMs + i * 1000),
              },
            });
            idMap.set(q.clientId, row.id);
            uploads.push(row);
          }

          for (let i = 0; i < spec.questions.length; i += 1) {
            const logic = spec.questions[i].conditionalLogic;
            if (!logic || !Array.isArray(logic.rules) || logic.rules.length === 0) continue;
            uploads[i] = await tx.uploadSurvey.update({
              where: { id: uploads[i].id },
              data: { conditionalLogic: remapConditionalLogicIds(logic, idMap) },
            });
          }

          return { ...createdSurvey, uploads };
        });
        surveysCreated += 1;
        console.log(`Created survey: "${spec.title}" (${survey.id}, ${survey.uploads.length} questions)`);
      } else {
        surveysReused += 1;
        console.log(`Reusing survey: "${spec.title}" (${survey.id}, ${survey.uploads.length} questions)`);
      }

      if (spec.responseCount > 0 && spec.buildAnswers && survey.uploads.length === spec.questions.length) {
        const startMs = new Date(survey.startDate).getTime();
        const windowEnd = Math.min(Date.now() - 10 * 60_000, new Date(survey.endDate).getTime() - 10 * 60_000);
        const spanDays = Math.max(0, Math.min(7, Math.floor((windowEnd - startMs) / DAY_MS)));
        for (let i = 0; i < spec.responseCount; i += 1) {
          const respondent = respondents[i % respondents.length];
          const existingResp = await prisma.surveyResponse.findFirst({
            where: { surveyId: survey.id, userId: respondent.id },
            select: { id: true },
          });
          if (existingResp) continue;

          const dayOffset = spanDays > 0 ? Math.floor((i * spanDays) / spec.responseCount) : 0;
          const durationSec = 55 + ((i * 29) % 156);
          const rawCreatedMs = windowEnd - dayOffset * DAY_MS - durationSec * 1000 - (i % 5) * 3600_000;
          const createdAt = new Date(Math.max(startMs, rawCreatedMs));
          const completedAt = new Date(Math.min(windowEnd, createdAt.getTime() + durationSec * 1000));
          const answerMap = spec.buildAnswers(survey.uploads, i);

          await prisma.surveyResponse.create({
            data: {
              surveyId: survey.id,
              userId: respondent.id,
              responses: JSON.stringify(answerMap),
              createdAt,
              completedAt,
            },
          });
          responsesCreated += 1;
        }
      }

      const actualCount = await prisma.surveyResponse.count({ where: { surveyId: survey.id } });
      if (survey.responsesSubmitted !== actualCount) {
        await prisma.survey.update({
          where: { id: survey.id },
          data: { responsesSubmitted: actualCount },
        });
      }
    }

    console.log(
      `Done: ${surveysCreated} survey(s) created, ${surveysReused} reused, ${responsesCreated} response(s) created.`,
    );
  } finally {
    await prisma.$disconnect();
    await pool.end().catch(() => {});
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  main().catch((err) => {
    console.error('Survey seed failed:', err.message);
    process.exit(1);
  });
}
