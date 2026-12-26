# Running JAY for others

For whoever runs the server behind JAY's online accounts. Nobody else needs this.

It has two parts. **The server** is a function and a database in a [Supabase](https://supabase.com) project, and is already running in JAY's own project. **The web page** is for signing in and for the administration from any browser. You put it online yourself. Both are free in small sizes.

## What is still to do

1. **Become the owner.** See [Administration](#administration)
2. **Put the web page online.** See [The web page](#the-web-page)
3. **Allow the way back from emails.** In the Supabase dashboard under **Authentication → URL Configuration**, add `http://127.0.0.1:47823/signed-in` and the address of your web page with a `/` at the end to the redirect URLs
4. **Connect a mail server** under **Authentication → Emails**. Supabase's own one only sends a few emails, and only to members of your team. Until then, people can't confirm their address or reset a password by email. Their recovery code works
5. **Google and Apple, if you like,** under **Authentication → Sign In / Providers**, with the IDs from their developer sites. Apple needs its paid developer programme. Until then their buttons are switched off

Before you let people sign up, tell them who you are and how to reach you, and what you do with their email address and cloud copy. [Privacy](PRIVACY.md) says what JAY itself does.

A free Supabase project pauses after about a week without any use. Nobody can sign in online until you wake it in the dashboard. Work on people's computers still opens.

## The web page

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and the folder `dist/web`, which `npm run build:web` makes.

1. In the Cloudflare dashboard, open **Workers & Pages** and choose **Create application → Get started → Drag and drop your files**
2. Give it a name, such as `jay-yours`. The page will be at `https://jay-yours.pages.dev`
3. Drop the folder `dist/web`, or a zip of what is in it, and press **Save and Deploy**
4. Add that address to Supabase's redirect URLs, as in step 3 above

For a newer version, choose **Create deployment** in the same project and drop the new folder.

**Set a shared key too.** The server slows down whoever guesses passwords. Seen from there, everyone who uses the page comes from Cloudflare, so without a key they also share one wider limit. Let a password manager make a long random text. Save it as the secret `JAY_GATEWAY_KEY` in both places: in Supabase under **Edge Functions → Secrets**, and in Cloudflare in the page's **Settings → Variables and Secrets**. Then upload the page again.

**Somewhere else?** Any computer with Node.js can run it with `npm run web`. Put a server with HTTPS in front that sets `X-Forwarded-For`, and set `JAY_BEHIND_PROXY=1`. Never offer it without HTTPS: browsers wouldn't keep the sign-in.

## Administration

You can be JAY's **owner**: the one administrator above all online accounts. That is separate from the administrator of a single computer, or everyone who installs JAY could give themselves Professional.

**Set yourself up, once:**

1. Create an online account with your email and a long password, on the web page or in JAY
2. Open JAY's project in the Supabase dashboard, go to **SQL Editor**, and run `select * from private.new_owner_code();`. It shows a code that works once, for an hour
3. Press **I run JAY's Supabase project**. On the web page it is at the bottom of your account, in JAY under **Settings → Online account and plans**. Enter the code and your password

From then on, sign in on any computer. The web page opens the administration at once. In JAY, use the new icon at the top, or the button in Settings in the smallest window.

- **Users:** find accounts, give someone Professional for free with or without an end, take it away, suspend an account, sign it out everywhere, delete it, make someone an administrator. Only the owner can do that last one, and only for a confirmed email
- **Plans and settings:** whether anyone may pick Professional, what Community gets, which AI services and integrations JAY may use, and a message to everyone
- **Security:** who signed in, from which kind of device, and wrong passwords
- **System status:** whether the server and its database answer, and how full it is
- **Changes:** which administrator changed what, and what was refused

Every change asks for your password if you haven't entered it in the last five minutes. Changes reach people within about an hour, or when they start JAY or open their plan. You never see anyone's work or API keys in it.

**Forgot the password?** Use **Forgot password?** with your recovery code, or an email. **Lost the account, or someone else got in?** Sign in with any other account and repeat steps 2 and 3. The old owner and every administrator lose their rights at once. So whoever can open the Supabase dashboard controls JAY: switch on two-factor sign-in there.

**What it can't do:** JAY is open source and runs on people's own computers. The server protects accounts, roles and the log, but someone who changes their copy of JAY can open features in it, and someone without an online account isn't reached by any of this.

## Another Supabase project

1. Run the files in `supabase/migrations` in its SQL editor, in order
2. Deploy `supabase/functions/jay` with [Supabase's own program](https://supabase.com/docs/guides/functions/deploy), as `supabase functions deploy jay --no-verify-jwt`. The function checks its own sign-ins
3. Change the address and the publishable key in `src/shared/project.ts`, and build JAY and the web page again

That key is meant to be public. Never put the secret key anywhere in JAY. The function gets the database's password from Supabase itself.
