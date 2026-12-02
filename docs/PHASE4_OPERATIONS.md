# Phase 4 — Developer Partner operations and dashboard notifications

## One role: Developer Partner

DEVPAGES has one invited role for independent website developers: **Developer Partner**. A Developer Partner is an existing developer who joins DEVPAGES to receive business leads and project opportunities. There is no separate partner role or partner workspace. Legacy accounts carrying the former `partner` role are migrated to `developer`.

The Developer Partner workspace includes:
- Leads: register prospects supplied or sourced through DEVPAGES and track their status.
- My Projects: projects owned by the Developer Partner account.
- Assigned Projects: client websites explicitly shared by an administrator through project membership.
- Client Payments: record client payments against the relevant agreed remittance agreement.
- Remittances: submit the agreed remittance and track administrator confirmation.
- Profile and support.

## Protecting DEVPAGES' business interests

No software can completely prevent an independent developer from taking a conversation off-platform or concealing a private agreement. The platform therefore uses traceability, controlled lead delivery and clear commercial terms rather than claiming an impossible technical guarantee.

Current controls:
1. Administrators can assign DEVPAGES-sourced business leads directly to a Developer Partner. The record stores its owner and server-created timestamp; the assigned developer receives an in-app notification.
2. Developer Partners can also register leads they source themselves. Administrators manage the lead pipeline and status; status changes notify the Developer Partner who owns the lead.
3. Administrators can share client website projects with a Developer Partner using view-only membership. Assignment is recorded in `project_members`, restricted to a user with the Developer Partner role, and generates an in-app notification. Project editing/deployment access remains owner-only until a later authorization enhancement.
4. Client payments are recorded against a client-specific agreement. The platform calculates the fixed or percentage remittance due from the recorded amount, and administrators are notified of new records.
5. Remittances require administrator confirmation before the financial ledger is posted. Administrators are notified when a remittance is submitted; the Developer Partner is notified when it is confirmed or rejected.
6. DEVPAGES-sourced client domain purchases should be placed and tracked through the DEVPAGES domain workflow. Hostinger registration and renewals remain manual as previously approved.

Recommended operating policy:
- Register a lead in DEVPAGES before first contact and keep all follow-up/status updates in the platform.
- Create an agreed remittance record for each client relationship before work begins. Make the fixed amount or percentage, due point, and evidence requirements explicit and accepted by both parties.
- Record every client payment promptly, submit the agreed remittance, and attach the relevant payment reference/evidence through the approved workflow.
- Route the client's domain purchase and renewal through DEVPAGES. Do not hand over registrar credentials; keep domain ownership and renewal records visible to the client and DEVPAGES.
- Make future lead access conditional on compliance with the signed Developer Partner terms. Repeated bypass, false records or unpaid remittances should trigger administrator review and suspension of further lead access, subject to the agreed terms and applicable law.

These are operational controls, not a guarantee against deliberate off-platform conduct. Stronger enforcement would require a signed Developer Partner agreement, a formal client lead-acceptance step, a documented domain checkout/payment flow and an audit trail of client acknowledgements.

## Notifications

Every authenticated workspace has a bell with an unread count. The count remains visible until the user opens the notification centre, at which point unread items are marked read. Notifications display title, message and timestamp. The dashboard refreshes the notification list periodically.

Current events include:
- Self-registered Developer Partner lead → administrators.
- Administrator-assigned DEVPAGES lead → the assigned Developer Partner.
- Lead status update → the Developer Partner who owns the lead.
- Project assignment → the assigned Developer Partner.
- Client payment record or remittance submission → administrators.
- Remittance confirmation or rejection → the affected Developer Partner.
- Hosting payment, refund and subscription grace/suspension events → affected customer.

Notifications use the user's own row-scoped `public.notifications` records and the existing self-read/self-update RLS policies.

## Support

- WhatsApp: +2349135424851
- Email: devlyonofficial@gmail.com

## Remaining work

Final responsive polish and complete customer, Developer Partner and administrator acceptance tests remain in Phase 4/Phase 5 respectively. Provider setup and live transaction tests remain gated by the Phase 3 operations guide.
