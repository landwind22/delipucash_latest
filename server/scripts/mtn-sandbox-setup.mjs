#!/usr/bin/env node

/**
 * Legacy MTN MoMo Sandbox Provisioning Script (Collections Only)
 *
 * Disbursements are handled by Flutterwave v3 Transfers (`server/lib/flutterwaveConfig.mjs`).
 * Creates API User + generates API Key for the MTN MoMo collection sandbox.
 *
 * Usage:
 *   node scripts/mtn-sandbox-setup.mjs <COLLECTION_PRIMARY_KEY>
 */

import crypto from 'crypto';

const SANDBOX_BASE = 'https://sandbox.momodeveloper.mtn.com';
const CALLBACK_HOST = 'https://webhook.site';

async function provisionApiUser(subscriptionKey, label) {
  const apiUserId = crypto.randomUUID();
  console.log(`\n--- ${label} ---`);
  console.log(`Generated API User ID: ${apiUserId}`);

  console.log('Creating API user...');
  const createRes = await fetch(`${SANDBOX_BASE}/v1_0/apiuser`, {
    method: 'POST',
    headers: {
      'X-Reference-Id': apiUserId,
      'Ocp-Apim-Subscription-Key': subscriptionKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      providerCallbackHost: CALLBACK_HOST,
    }),
  });

  if (!createRes.ok) {
    const body = await createRes.text();
    throw new Error(`Failed to create API user (${createRes.status}): ${body}`);
  }
  console.log('API user created successfully.');

  console.log('Generating API key...');
  const keyRes = await fetch(`${SANDBOX_BASE}/v1_0/apiuser/${apiUserId}/apikey`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': subscriptionKey,
    },
  });

  if (!keyRes.ok) {
    const body = await keyRes.text();
    throw new Error(`Failed to generate API key (${keyRes.status}): ${body}`);
  }

  const { apiKey } = await keyRes.json();
  console.log('API key generated successfully.');

  return { apiUserId, apiKey };
}

async function main() {
  const args = process.argv.slice(2);

  if (args.length < 1) {
    console.error('Usage: node scripts/mtn-sandbox-setup.mjs <COLLECTION_KEY>');
    console.error('');
    console.error('  COLLECTION_KEY      Your MTN Collection subscription primary key');
    process.exit(1);
  }

  const [collectionKey] = args;
  const envLines = [];

  try {
    const collection = await provisionApiUser(collectionKey, 'Collection');
    envLines.push(`MTN_USER_ID="${collection.apiUserId}"`);
    envLines.push(`MTN_API_KEY="${collection.apiKey}"`);
    envLines.push(`MTN_PRIMARY_KEY="${collectionKey}"`);

    console.log('\n========================================');
    console.log('Add these to your .env file:');
    console.log('========================================\n');
    envLines.forEach(line => console.log(line));
    console.log('X_TARGET_ENVIRONMENT="sandbox"');
    console.log('');
  } catch (error) {
    console.error('\nError:', error.message);
    process.exit(1);
  }
}

main();
