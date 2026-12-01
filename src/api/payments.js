/**
 * Payments API Handlers
 * Endpoints for Stripe payments, deposits, and donations
 */

import { COST_POLICY, retentionWithinCap } from '../utils/cost-policy.js';
import Stripe from 'stripe';
import { contentDeletedResponse } from './content.js';
import { authenticate } from '../auth/middleware.js';
import { handleLocalDepositUnavailable, handleLocalDonationUnavailable } from './local-payments.js';
import { 
  calculateTotalWithFees,
  formatCents, 
  calculateRetentionCost,
  calculateDonationMonths,
  cappedDonationMonths,
  calculateNewExpiration,
  minimumDonationCents,
  MIN_DONATION_CENTS
} from '../utils/pricing.js';
import { recordDeposit, recordDispute, recordPayment } from '../utils/platform-stats.js';

/**
 * POST /api/balance/deposit
 * Create a Stripe checkout session for depositing funds
 */
export async function handleCreateDeposit(request, env) {
  if (env.ENVIRONMENT === 'local') {
    return handleLocalDepositUnavailable();
  }

  const authResult = await authenticate(request, env);
  
  if (!authResult.authenticated) {
    return new Response(
      JSON.stringify({
        error: 'Unauthorized',
        message: 'Authentication required'
      }),
      {
        status: 401,
        headers: { 'content-type': 'application/json' }
      }
    );
  }

  try {
    const data = await request.json();
    const amount_cents = data.amount_cents;

    // Validate amount
    if (!Number.isInteger(amount_cents) || amount_cents < MIN_DONATION_CENTS) {
      return new Response(
        JSON.stringify({
          error: 'Invalid amount',
          message: 'Minimum deposit is $1.00 (100 cents)'
        }),
        {
          status: 400,
          headers: { 'content-type': 'application/json' }
        }
      );
    }

    // Validate amount is an integer
    if (!Number.isInteger(amount_cents)) {
      return new Response(
        JSON.stringify({
          error: 'Invalid amount',
          message: 'Amount must be a whole number of cents'
        }),
        {
          status: 400,
          headers: { 'content-type': 'application/json' }
        }
      );
    }

    // Validate amount is positive
    if (amount_cents <= 0) {
      return new Response(
        JSON.stringify({
          error: 'Invalid amount',
          message: 'Amount must be greater than zero'
        }),
        {
          status: 400,
          headers: { 'content-type': 'application/json' }
        }
      );
    }

    // Until 30 days old, each deposit is capped. Missing age fails closed.
    const profileResponse = await env.USER_PROFILES.get(env.USER_PROFILES.idFromName(authResult.user.userId))
      .fetch(new Request('http://internal/profile'));
    if (!profileResponse.ok) return Response.json({ error: 'profile_unavailable' }, { status: 503 });
    const profile = await profileResponse.json();
    const age = Date.now() - new Date(profile.created_at).getTime();
    if ((!Number.isFinite(age) || age < 30 * 86400000) && amount_cents > COST_POLICY.newAccountDepositCapCents) {
      return Response.json({ error: 'new_account_deposit_cap', message: 'Accounts under 30 days old may deposit at most $20 at a time' }, { status: 400 });
    }

    // Calculate total charge (credit amount + fees)
    // User wants amount_cents credit, so we calculate how much to charge them
    const feeBreakdown = calculateTotalWithFees(amount_cents);

    // Initialize Stripe
    const stripe = new Stripe(env.STRIPE_SECRET_KEY, {
      apiVersion: '2024-11-20.acacia'
    });

    // Stripe returns the browser here; outside production, back to the origin that asked
    const baseUrl = env.ENVIRONMENT === 'production'
      ? 'https://hashbin.org'
      : new URL(request.url).origin;

    // Create Stripe Checkout session. The receipt itemizes the credit and the card payment
    // cost added to cover Stripe's fee (L20); /docs/deposits.html explains the arithmetic.
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: [
        {
          price_data: {
            currency: 'usd',
            product_data: {
              name: 'HashBin balance credit',
              description: `${formatCents(amount_cents)} added to your HashBin balance`
            },
            unit_amount: feeBreakdown.creditCents
          },
          quantity: 1
        },
        {
          price_data: {
            currency: 'usd',
            product_data: {
              name: 'Card payment cost',
              description: 'Covers Stripe\'s fee of 2.9% of this payment plus $0.30, rounded up to the cent. HashBin keeps none of it. Details: hashbin.org/docs/deposits.html'
            },
            unit_amount: feeBreakdown.feeCents
          },
          quantity: 1
        }
      ],
      mode: 'payment',
      success_url: `${baseUrl}/deposit?status=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/deposit?status=cancel`,
      client_reference_id: authResult.user.userId,
      metadata: {
        user_id: authResult.user.userId,
        type: 'deposit',
        amount_cents: amount_cents.toString()
      },
      customer_email: authResult.user.email,
      automatic_tax: {
        enabled: true
      }
    });

    return new Response(
      JSON.stringify({
        checkout_url: session.url,
        session_id: session.id,
        amount_breakdown: {
          credit_cents: feeBreakdown.creditCents,
          fee_cents: feeBreakdown.feeCents,
          total_charge_cents: feeBreakdown.totalChargeCents
        }
      }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' }
      }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({
        error: 'Internal error',
        message: error.message
      }),
      {
        status: 500,
        headers: { 'content-type': 'application/json' }
      }
    );
  }
}

/**
 * POST /api/payments/webhook
 * Handle Stripe webhook events
 */
export async function handleStripeWebhook(request, env) {
  if (env.ENVIRONMENT === 'local') {
    return new Response(
      JSON.stringify({
        error: 'Stripe disabled in local mode',
        message: 'Stripe webhooks are not processed in local mode.'
      }),
      {
        status: 400,
        headers: { 'content-type': 'application/json' }
      }
    );
  }

  try {
    const stripe = new Stripe(env.STRIPE_SECRET_KEY, {
      apiVersion: '2024-11-20.acacia'
    });

    // Get the signature from headers
    const signature = request.headers.get('stripe-signature');
    if (!signature) {
      return new Response(
        JSON.stringify({
          error: 'Missing signature'
        }),
        {
          status: 400,
          headers: { 'content-type': 'application/json' }
        }
      );
    }

    // Get raw body
    const body = await request.text();

    // Verify webhook signature
    let event;
    try {
      event = await stripe.webhooks.constructEventAsync(
        body,
        signature,
        env.STRIPE_WEBHOOK_SECRET
      );
    } catch (err) {
      return new Response(
        JSON.stringify({
          error: 'Invalid signature',
          message: err.message
        }),
        {
          status: 400,
          headers: { 'content-type': 'application/json' }
        }
      );
    }

    // Handle the event
    switch (event.type) {
      case 'checkout.session.completed':
        await handleCheckoutSessionCompleted(event.data.object, env);
        break;
      
      case 'checkout.session.expired':
        // Log for debugging - no action needed
        console.log('Checkout session expired:', event.data.object.id);
        break;
      
      case 'charge.dispute.created':
        // Log dispute for admin review
        console.error('Dispute created:', event.data.object);
        // Record dispute in platform stats
        await recordDispute(env);
        // Create alert for admin
        await createDisputeAlert(env, event.data.object);
        break;
      
      default:
        console.log(`Unhandled event type: ${event.type}`);
    }

    return new Response(
      JSON.stringify({ received: true }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' }
      }
    );
  } catch (error) {
    console.error('Webhook error:', error);
    return new Response(
      JSON.stringify({
        error: 'Webhook processing failed',
        message: error.message
      }),
      {
        status: 500,
        headers: { 'content-type': 'application/json' }
      }
    );
  }
}

/**
 * Handle successful checkout session
 */
async function handleCheckoutSessionCompleted(session, env) {
  const type = session.metadata.type;
  const userId = session.client_reference_id || session.metadata.user_id ||
    (type === 'donation' && session.metadata.cid ? `donation:${session.metadata.cid}` : null);
  const amount_cents = parseInt(session.metadata.amount_cents);

  if (!userId) {
    console.error('No user_id in checkout session:', session.id);
    return;
  }

  // Check if this session has already been processed (idempotency check)
  const paymentRecordId = env.PAYMENT_RECORDS.idFromName(userId);
  const paymentRecordStub = env.PAYMENT_RECORDS.get(paymentRecordId);
  
  const existsResponse = await paymentRecordStub.fetch(
    new Request(`http://internal/session/exists?session_id=${session.id}`)
  );
  const existsData = await existsResponse.json();
  
  if (existsData.exists) {
    console.log(`Session ${session.id} already processed. Skipping duplicate webhook.`);
    return;
  }

  if (type === 'deposit') {
    // Credit user balance
    const userProfileId = env.USER_PROFILES.idFromName(userId);
    const userProfileStub = env.USER_PROFILES.get(userProfileId);

    // Get current balance before deposit
    const balanceResponse = await userProfileStub.fetch(
      new Request('http://internal/balance')
    );
    const balanceData = await balanceResponse.json();
    const balance_before = balanceData.balance_cents;

    // Deposit to balance
    const depositResponse = await userProfileStub.fetch(
      new Request('http://internal/balance/deposit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // deposit_id marks a real deposit (balance.deposited, DBA B11 J7), not a refund or rollback.
        body: JSON.stringify({ amount_cents, deposit_id: session.id })
      })
    );

    if (depositResponse.ok) {
      const depositData = await depositResponse.json();
      
      // Record transaction
      const transactionId = session.id;
      const paymentRecordId = env.PAYMENT_RECORDS.idFromName(userId);
      const paymentRecordStub = env.PAYMENT_RECORDS.get(paymentRecordId);

      // The card payment cost is what was charged beyond the credit and any sales tax
      const taxCents = session.total_details?.amount_tax || 0;
      const cardCostCents = session.amount_total - taxCents - amount_cents;

      await paymentRecordStub.fetch(
        new Request('http://internal/transaction', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            transaction_id: transactionId,
            type: 'deposit',
            user_id: userId,
            amount_cents: amount_cents,
            balance_before_cents: balance_before,
            balance_after_cents: depositData.balance_after_cents,
            stripe_session_id: session.id,
            stripe_payment_intent: session.payment_intent,
            stripe_fee_cents: cardCostCents,
            tax_cents: taxCents
          })
        })
      );

      console.log(`Deposit completed: ${amount_cents} cents for user ${userId}`);
      
      // Record platform statistics
      await recordDeposit(env, amount_cents);
      
      // TODO: Send receipt email
    }
  } else if (type === 'donation') {
    // Handle CID donation
    const cid = session.metadata.cid;
    const donorId = session.metadata.donor_id === 'anonymous' ? null : session.metadata.donor_id;

    // Get content metadata to find size
    const contentMetadataId = env.CONTENT_METADATA.idFromName(cid);
    const contentMetadataStub = env.CONTENT_METADATA.get(contentMetadataId);
    
    const contentResponse = await contentMetadataStub.fetch(
      new Request('http://internal/content')
    );

    if (contentResponse.ok) {
      const content = await contentResponse.json();
      const size_bytes = content.size_bytes;

      // Whole months to add (same rule the checkout quoted)
      const monthsToAdd = Number(session.metadata.retention_months) || calculateDonationMonths(amount_cents, size_bytes);

      // Extend retention
      const transactionId = session.id;
      const extendResponse = await contentMetadataStub.fetch(
        new Request('http://internal/extend', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            months_to_add: monthsToAdd,
            amount_cents: amount_cents,
            payer_id: donorId,
            payment_id: transactionId
          })
        })
      );

      if (!extendResponse.ok) {
        // A concurrent extension can fill the cap after checkout. Refund this
        // payment rather than silently collecting money for rejected retention.
        if ([400, 404, 410].includes(extendResponse.status)) {
          const stripe = new Stripe(env.STRIPE_SECRET_KEY);
          await stripe.refunds.create({ payment_intent: session.payment_intent }, { idempotencyKey: `retention-cap-${session.id}` });
          return;
        }
        throw new Error('Donation retention could not be applied');
      }
      const extendData = await extendResponse.json();

      // Update ExpirationIndex with new expiration date
      if (content.expires_at && extendData.expires_at) {
        try {
          const expirationIndexId = env.EXPIRATION_INDEX.idFromName('global');
          const expirationIndexStub = env.EXPIRATION_INDEX.get(expirationIndexId);
          
          await expirationIndexStub.fetch(
            new Request('http://internal/update', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                hash_256t: cid,
                old_expires_at: content.expires_at,
                new_expires_at: extendData.expires_at
              })
            })
          );
        } catch (error) {
          // Log error but don't fail the donation
          console.error('Failed to update ExpirationIndex:', error);
        }
      }

      // Record anonymous donations too, so webhook retries remain idempotent.
      {
        const paymentRecordId = env.PAYMENT_RECORDS.idFromName(userId);
        const paymentRecordStub = env.PAYMENT_RECORDS.get(paymentRecordId);

        // Calculate Stripe fee
        const totalCharged = session.amount_total; // in cents
        const stripeFee = totalCharged - amount_cents;

        await paymentRecordStub.fetch(
          new Request('http://internal/transaction', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              transaction_id: transactionId,
              type: 'donation_received',
              user_id: donorId || userId,
              amount_cents: amount_cents,
              balance_before_cents: 0,
              balance_after_cents: 0,
              stripe_session_id: session.id,
              stripe_payment_intent: session.payment_intent,
              stripe_fee_cents: stripeFee,
              cid: cid,
              retention_months: monthsToAdd
            })
          })
        );
      }

      await recordPayment(env, 'donation_received', amount_cents);
      console.log(`Donation completed: ${amount_cents} cents for CID ${cid} by ${donorId || 'anonymous'}`);
      // Note: No email notification for donations per requirements
    } else {
      if ([404, 410].includes(contentResponse.status)) {
        const stripe = new Stripe(env.STRIPE_SECRET_KEY);
        await stripe.refunds.create({ payment_intent: session.payment_intent }, { idempotencyKey: `retention-cap-${session.id}` });
      } else {
        throw new Error('Donation content unavailable');
      }
    }
  }
}

/**
 * POST /api/donate/cid/:cid
 * Create a Stripe checkout session for donating to a CID (anonymous allowed)
 */
export async function handleCreateDonation(request, env, cid) {
  if (env.ENVIRONMENT === 'local') {
    return handleLocalDonationUnavailable();
  }

  try {
    const data = await request.json();
    const amount_cents = data.amount_cents;

    // Validate amount
    if (!amount_cents || amount_cents < 100) {
      return new Response(
        JSON.stringify({
          error: 'Invalid amount',
          message: 'Minimum donation is $1.00 (100 cents)'
        }),
        {
          status: 400,
          headers: { 'content-type': 'application/json' }
        }
      );
    }

    // Check if content exists
    const contentMetadataId = env.CONTENT_METADATA.idFromName(cid);
    const contentMetadataStub = env.CONTENT_METADATA.get(contentMetadataId);
    
    const existsResponse = await contentMetadataStub.fetch(
      new Request('http://internal/exists')
    );
    const existsData = await existsResponse.json();

    if (existsData.deleted) {
      return contentDeletedResponse();
    }

    if (!existsData.exists) {
      return new Response(
        JSON.stringify({
          error: 'Content not found',
          message: 'The specified CID does not exist'
        }),
        {
          status: 404,
          headers: { 'content-type': 'application/json' }
        }
      );
    }

    // Whole months this donation buys; refuse donations that wouldn't add any
    const monthsAdded = cappedDonationMonths(amount_cents, existsData.size_bytes, existsData.expires_at);
    if (monthsAdded < 1) {
      const isInline = existsData.size_bytes <= 64;
      return new Response(
        JSON.stringify({
          error: isInline ? 'Inline content' : 'Donation too small',
          message: isInline
            ? 'This content is stored in its CID and is free to keep; it needs no donations'
            : `A donation must buy at least one month of retention: minimum ${formatCents(minimumDonationCents(existsData.size_bytes))}`,
          min_amount_cents: isInline ? null : minimumDonationCents(existsData.size_bytes)
        }),
        { status: 400, headers: { 'content-type': 'application/json' } }
      );
    }
    if (!retentionWithinCap(existsData.expires_at, monthsAdded)) {
      return Response.json({ error: 'retention_cap', message: 'This donation would exceed 10 years of prepaid retention' }, { status: 400 });
    }
    const newExpiration = new Date(calculateNewExpiration(existsData.expires_at, monthsAdded));

    // Initialize Stripe
    const stripe = new Stripe(env.STRIPE_SECRET_KEY, {
      apiVersion: '2024-11-20.acacia'
    });

    // Stripe returns the browser here; outside production, back to the origin that asked
    const baseUrl = env.ENVIRONMENT === 'production'
      ? 'https://hashbin.org'
      : new URL(request.url).origin;

    // Get optional donor user ID
    const authResult = await authenticate(request, env);
    const donorId = authResult.authenticated ? authResult.user.userId : null;

    // Create Stripe Checkout session
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: [
        {
          price_data: {
            currency: 'usd',
            product_data: {
              name: `Extend HashBin Content (${cid.substring(0, 12)}...)`,
              description: `Donate ${formatCents(amount_cents)} to extend retention by ${monthsAdded} month(s)`
            },
            unit_amount: amount_cents
          },
          quantity: 1
        }
      ],
      mode: 'payment',
      success_url: `${baseUrl}/info.html?cid=${encodeURIComponent(cid)}&donation=success`,
      cancel_url: `${baseUrl}/info.html?cid=${encodeURIComponent(cid)}&donation=cancel`,
      client_reference_id: donorId,
      metadata: {
        type: 'donation',
        cid: cid,
        amount_cents: amount_cents.toString(),
        retention_months: monthsAdded.toString(),
        donor_id: donorId || 'anonymous'
      },
      automatic_tax: {
        enabled: true
      }
    });

    return new Response(
      JSON.stringify({
        checkout_url: session.url,
        session_id: session.id,
        estimated_months_added: monthsAdded,
        estimated_new_expiration: newExpiration.toISOString(),
        current_expiration: existsData.expires_at,
        amount_cents: amount_cents
      }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' }
      }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({
        error: 'Donation creation failed',
        message: error.message
      }),
      {
        status: 500,
        headers: { 'content-type': 'application/json' }
      }
    );
  }
}
export async function handleCalculateRetention(request, env) {
  try {
    const data = await request.json();
    const size_bytes = data.size_bytes;
    const retention_months = data.retention_months;

    if (!size_bytes || size_bytes < 0) {
      return new Response(
        JSON.stringify({
          error: 'Invalid size',
          message: 'Size must be a positive number'
        }),
        {
          status: 400,
          headers: { 'content-type': 'application/json' }
        }
      );
    }

    if (!Number.isInteger(retention_months) || retention_months < 1 || retention_months > COST_POLICY.maxRetentionMonths) {
      return new Response(
        JSON.stringify({
          error: 'Invalid retention',
          message: 'Retention must be 1–120 whole months'
        }),
        {
          status: 400,
          headers: { 'content-type': 'application/json' }
        }
      );
    }

    const cost_cents = calculateRetentionCost(size_bytes, retention_months);

    return new Response(
      JSON.stringify({
        size_bytes: size_bytes,
        retention_months: retention_months,
        cost_cents: cost_cents,
        cost_formatted: formatCents(cost_cents)
      }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' }
      }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({
        error: 'Calculation failed',
        message: error.message
      }),
      {
        status: 400,
        headers: { 'content-type': 'application/json' }
      }
    );
  }
}

/**
 * Create an alert for a Stripe dispute
 */
async function createDisputeAlert(env, dispute) {
  try {
    const alertId = env.ALERT_STORE.idFromName('global');
    const alertStub = env.ALERT_STORE.get(alertId);
    
    await alertStub.fetch(
      new Request('https://dummy/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'dispute_created',
          severity: 'critical',
          title: 'New Stripe Dispute Received',
          message: `Dispute for payment ${dispute.payment_intent} - Amount: $${(dispute.amount / 100).toFixed(2)}`,
          metadata: {
            dispute_id: dispute.id,
            payment_intent_id: dispute.payment_intent,
            amount_cents: dispute.amount,
            reason: dispute.reason,
            status: dispute.status
          }
        })
      })
    );
  } catch (error) {
    console.error('Failed to create dispute alert:', error);
  }
}
