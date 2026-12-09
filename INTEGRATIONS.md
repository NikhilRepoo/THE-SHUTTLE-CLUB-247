# The Shuttle Masters registration integrations

## Data

- `registrations` holds one player per submission, contact information, selected gender, original total in paise, verified payment reference and verification timestamp. Earlier single-category registrations retain their original fields.
- `category_entries` holds one line per selected category with ₹249 fee, pending/confirmed/paid-waitlist/withdrawn state, queue timestamp, and refund amount and state. Queue order uses verification timestamp and registration ID as a tie breaker. The cap is 16 confirmed places per category.
- `registration_events` is a durable ordered feed of submitted, confirmed, waitlisted, promoted, and withdrawn events. D1 records promotion and withdrawal events in the same transaction as the state change.
- For a spreadsheet mirror, use registration ID as the Registrations key, registration ID plus category for Entries, and event ID for Events. Keep the sheet private and never export attachments.

## Checkout and payment verification

1. Current UPI links prefill the total selected on the form. Organizers can record a received transfer from the dashboard using the exact bank amount and unique transaction reference. Payment screenshots are supporting evidence.
2. To enable a merchant checkout, set `CHECKOUT_ADAPTER_URL` and secret `CHECKOUT_ADAPTER_KEY` on Sites. After submission the status page exposes Continue to secure payment. The site calls the HTTPS adapter with a bearer key and {registrationId, amountPaise, currency, items, expiresAt, returnUrl}. The adapter creates or reuses exactly one provider checkout per registration ID, returns {url}, and expires payment at the cutoff. For Razorpay, use a standard Payment Link with INR, the stored integer amount, registration UUID as reference, and partial payments disabled. Treat duplicate requests for that reference as lookups. Never calculate the amount from a browser query parameter.
3. Verify the provider's signature against the raw webhook and reconcile its captured payment, merchant account, amount, currency, and registration reference. Translate it to {registrationId, paymentId, amountPaise, currency:"INR", status:"captured"}.
4. POST that JSON to `/api/payments/webhook` with `X-Payment-Signature`, a hex HMAC-SHA256 of the exact JSON bytes using `PAYMENT_WEBHOOK_SECRET`. Duplicate callbacks for the same transfer return success; invalid amounts do not assign places. Reconcile any captured payment rejected by the site with the organizer.
5. Refunds are tracked per withdrawn category as pending or processed. Issue each pending refund separately through the original payment channel and then use Record refund processed. The site itself does not move refund funds.

## WhatsApp and email

Set secret `NOTIFICATION_KEY` and connect a server-side automation. Read `GET /api/notifications?after=0` with its bearer key, then continue from the last delivered cursor. For near-real-time delivery, configure an automation worker to consume this endpoint frequently. Use the event ID, channel and recipient as your delivery deduplication key, persist per-recipient success, and advance the cursor only after all intended deliveries succeed. Do not expose the endpoint key in the browser. Confirm the club inbox is the intended host email before enabling production.

Use the returned host WhatsApp and email plus the player's registration phone and email. Use an approved WhatsApp Business template with recipient opt-in, and a verified email sender with an email API such as Resend. Normalize Indian WhatsApp numbers to international format. Send a private status link only to the player or guardian. Do not send dates of birth or documents. Receipts should itemize each original category at ₹249 and itemize the affected category's status, refund amount, and original total separately. The latest status values in items may reflect changes after the event, so use the event's category and state for its title.

## Message text

- Submitted: “Registration received. Entry fees: {{category_lines}}. Total payable: ₹{{total}}. Category placement is assigned after payment verification. Save your private status link.”
- Confirmed: “Payment verified. {{category}} is confirmed. Original registration total: ₹{{total}}. {{category_lines}}.”
- Waitlisted: “Payment verified. {{category}} is on the paid waitlist. Check your private status link for your current queue position. Original registration total: ₹{{total}}. {{category_lines}}.”
- Promoted: “A place opened in {{category}}. Your paid waitlist entry is now confirmed. No additional payment is due for this category. {{category_lines}}.”
- Withdrawn before cutoff: “{{category}} has been withdrawn. Refund ₹249 for this category is pending and will be processed within 4 working days. {{category_lines}}.”
- Withdrawn after cutoff: “{{category}} has been withdrawn. The deadline has passed and the withdrawal is non-refundable. Refund ₹0. {{category_lines}}.”

New registrations and refundable withdrawals close at the end of 31 December 2026 IST. Later paid withdrawals are recorded with ₹0 refund and do not trigger automatic promotion. Unverified payments require reconciliation with the organizer before category withdrawal.
