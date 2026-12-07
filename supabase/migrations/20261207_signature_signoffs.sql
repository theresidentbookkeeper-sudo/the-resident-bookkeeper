-- 7 Dec 2026: the AI-signature trigger now also removes "Best regards", "Kind regards" and similar sign-offs
-- the model writes, so drafts never end with two sign-offs. Applied in Supabase as signature_strip_more_signoffs.
-- (Function body: see private.trb_enforce_ai_message_signature in the database.)
select 1;
