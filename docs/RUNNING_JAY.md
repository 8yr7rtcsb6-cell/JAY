# Running JAY for others

For whoever runs the Supabase project behind JAY's online accounts. Nobody else needs this.

## Set the project up

New users need this set up in the Supabase dashboard:

1. **Authentication → URL Configuration:** add `http://127.0.0.1:47823/signed-in` to the redirect URLs
2. **Authentication → Sign In / Providers:** switch on Google and Apple with the IDs from their developer sites. Apple needs its paid developer programme. Until then JAY shows those buttons switched off
3. **Authentication → Emails:** connect a mail server. Supabase's own one only sends a few emails, and only to members of your team

**To use another project:** run the files in `supabase/migrations` in its SQL editor, and change the two lines in `src/main/sync/project.ts` to its address and publishable key. That key is meant to be public. Never put the secret key there.

Before you let people sign up, tell them who you are and how to reach you, and what you do with their email address and cloud copy. [Privacy](PRIVACY.md) says what JAY itself does.

## Administration

If the project is yours, you can be its **owner**: the one administrator above all online accounts. That is separate from the administrator of a single computer, or everyone who installs JAY could give themselves Professional.

**Set yourself up, once:**

1. In **Settings → Online account and plans**, create an online account with your email and a password, confirm the email, and sign in
2. Open JAY's project in the Supabase dashboard, go to **SQL Editor**, and run `select * from private.new_owner_code();`. It shows a code that works once, for an hour
3. Back in JAY, press **I run JAY's Supabase project** at the bottom of the same page, and enter the code and your password

A new icon at the top opens **Administration**. In the smallest window, use the button in Settings.

- **Users:** find accounts, give someone Professional for free with or without an end, take it away, suspend an account, make someone an administrator. Only the owner can do that last one
- **Plans and settings:** whether anyone may pick Professional, what Community gets, which AI services and integrations JAY may use, and a message to everyone
- **Activity:** who changed what, and what was refused

Every change asks for your password again. Changes reach people within about an hour, or when they start JAY or open their plan. You never see anyone's work or API keys.

**Forgot the password?** Use **Forgot password** when you sign in. **Lost the account, or someone else got in?** Sign in with any other account and repeat steps 2 and 3. The old owner and every administrator lose their rights at once. So whoever can open the Supabase dashboard controls JAY: switch on two-factor sign-in there.

**What it can't do:** JAY is open source and runs on people's own computers. The server protects accounts, roles and the log, but someone who changes their copy of JAY can open features in it, and someone without an online account isn't reached by any of this.
