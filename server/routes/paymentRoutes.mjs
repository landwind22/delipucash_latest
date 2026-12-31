import express from 'express';
import {
  initiatePayment,
  handleCallback,
  handleFlutterwaveWebhook,
  getPaymentHistory,
  updatePaymentStatus,
  initiateDisbursement,
} from '../controllers/paymentController.mjs';
import { redeemRewards } from '../controllers/rewardController.mjs';
import { verifyToken, requireAdmin } from '../utils/verifyUser.mjs';
import { requireDeviceAttestation } from '../lib/deviceAttestation.ts';
import { paymentLimiter, withdrawLimiter, callbackLimiter } from '../lib/rateLimit.ts';

const router = express.Router();

router.post('/initiate', verifyToken, paymentLimiter, initiatePayment);
router.post('/disburse', verifyToken, requireAdmin, paymentLimiter, initiateDisbursement);
router.post('/callback', callbackLimiter, handleCallback);
router.post('/webhooks/flutterwave', callbackLimiter, handleFlutterwaveWebhook);
router.get('/users/:userId/payments', verifyToken, getPaymentHistory);
router.put('/payments/:paymentId/status', verifyToken, requireAdmin, updatePaymentStatus);
router.post('/withdraw', verifyToken, withdrawLimiter, requireDeviceAttestation(), redeemRewards);

export default router;
