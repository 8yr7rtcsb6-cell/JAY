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

You can be JAY's **owner**: the one administrator above all online accounts. That is separate from the administrator of a single computer, or everyone who installs JAY could give themselves every plan.

**Set yourself up, once:**

1. Create an online account with your email and a long password, on the web page or in JAY
2. Open JAY's project in the Supabase dashboard, go to **SQL Editor**, and run `select * from private.new_owner_code();`. It shows a code that works once, for an hour
3. Press **I run JAY's Supabase project**. On the web page it is at the bottom of your account, in JAY under **Settings → Online account and plans**. Enter the code and your password

From then on, sign in on any computer. The web page opens the administration at once. In JAY, use the new icon at the top, or the button in Settings in the smallest window.

- **Users:** find accounts, give someone Maker, Professional or Enterprise for free, with or without an end, set someone to Community, suspend an account, sign it out everywhere, delete it, make someone an administrator. Only the owner can do that last one, and only for a confirmed email
- **Plans and settings:** starting and stopping payments, whether plans may be picked for free until then, what Community gets, which AI services and integrations JAY may use, and a message to everyone
- **Security:** who signed in, from which kind of device, and wrong passwords
- **System status:** whether the server and its database answer, and how full it is
- **Changes:** which administrator changed what, and what was refused

Every change asks for your password if you haven't entered it in the last five minutes. Changes reach people within about an hour, or when they start JAY or open their plan. You never see anyone's work or API keys in it.

**Forgot the password?** Use **Forgot password?** with your recovery code, or an email. **Lost the account, or someone else got in?** Sign in with any other account and repeat steps 2 and 3. The old owner and every administrator lose their rights at once. So whoever can open the Supabase dashboard controls JAY: switch on two-factor sign-in there.

**What it can't do:** JAY is open source and runs on people's own computers. The server protects accounts, roles and the log, but someone who changes their copy of JAY can open features in it, and someone without an online account isn't reached by any of this.

## Payments

Community is free. Maker, Professional and Enterprise cost money. Until you start payments nobody can buy them, so only you and people you give a plan to have one. **Anyone may pick a plan for free**, under Administration → Plans and settings, opens them to everyone until you start. JAY takes payments through [Stripe](https://stripe.com), which has no monthly fee and keeps a part of each payment. JAY never sees a card number.

**First with made-up cards:**

1. Create a Stripe account. Stay in its test mode, or in a sandbox
2. In Stripe under **Developers → API keys**, create a **restricted key**. Give it **Write** for Products, Prices, Customers, Checkout Sessions, Customer portal, Subscriptions and Webhook Endpoints, and **None** for the rest. It starts with `rk_test_`
3. In the Supabase dashboard, open **Edge Functions → Secrets** and add `STRIPE_SECRET_KEY` with that key. Never put it anywhere else, and never into a chat
4. In JAY or on the web page, open **Administration → Plans and settings** as the owner and press **Try the payments out**. JAY sets up its prices, the page for changing and cancelling, and Stripe's messages by itself
5. Subscribe with the card `4242 4242 4242 4242`, any later date and any code. Then cancel again. Only administrators see any of this

**Then for real:** let Stripe check your account, make a restricted key with the same rights in live mode, replace the secret, and press **Start selling**. From that moment people can buy Maker, Professional and Enterprise. Free picks end, and nobody is charged without subscribing. What you gave to people stays.

**Stop taking payments** ends selling. Nobody can buy a plan then. Subscriptions that already run go on and can still be cancelled: end them in Stripe if you want them to stop.

**What stays your job:** being old enough for a contract with Stripe, or having someone who is, terms for buyers, refunds, and taxes. Prices are shown as including tax, but JAY neither works it out nor pays it. In many countries, selling something digital to a private person means VAT where they live. Ask someone who knows, before you go live.

**Teams:** five people share one Enterprise plan, also one you gave away. In **Users** you see who is in which team. Suspending the owner of a team closes its plan for everyone in it.

The prices and the size of a team are in `supabase/functions/jay/plans.ts`, for the server and for JAY. People who already pay keep the price they started with.

## New versions

Every JAY from 0.5.0 on looks at the releases of the project on GitHub. `launcher/source.json` says where that is, and holds the public half of the key that signs updates.

1. Raise the version in `package.json` and the documents, and write "New in …" into the release notes. People read that text before they update
2. `npm run build`, `npm test`, then `npm run package` for each system
3. `JAY_UPDATE_KEY=… npm run release` makes the update in `dist/release`
4. Make a GitHub release with the tag `v` and the version. Attach **everything** in `dist/release`, the installers and `SHA256SUMS.txt`. It counts as soon as it is the latest release

**The secret key** decides what runs on everybody's computer. Whoever has it, and your GitHub account, can replace JAY everywhere. Keep it out of the repository and in a password manager. If you lose it, JAY goes on working, but everyone has to install the next version by hand.

An update brings JAY's own code. With a new Electron, new packages or a changed launcher, `npm run release` notices, and JAY sends people to the installer instead.

## Another Supabase project

1. Run the files in `supabase/migrations` in its SQL editor, in order
2. Deploy `supabase/functions/jay` with [Supabase's own program](https://supabase.com/docs/guides/functions/deploy), as `supabase functions deploy jay --no-verify-jwt`. The function checks its own sign-ins
3. Change the address and the publishable key in `src/shared/project.ts`, and build JAY and the web page again

That key is meant to be public. Never put the secret key anywhere in JAY. The function gets the database's password from Supabase itself.
