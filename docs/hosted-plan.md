# Hosted plan and community fund

**Status:** a proposal. Several choices below were decided on 19/12/2026 and are marked as such. Nothing is built or deployed. Still open: what a hosted user costs (decision 2), the fee and how it's charged (decision 8), and how donations are received (decision 9). It sits beside the "Fully hosted (planned)" column on the website and says how that column could work, what's missing, and what has to be decided first.

## The idea

Today you run Personal Memory in your own AWS account, and AWS bills you. That stays free and stays the main way to run it.

The hosted plan is for people who don't want an AWS account. Hamish runs the infrastructure for them, and they pay a small fee once they're on their feet.

The first months are paid for by a **community fund**: a pot of money, seeded with about US$200 by Hamish, that anyone can see. It is one shared pool, not a credit for each person. Each new hosted user draws their first months from it, so early users get set up for free, on him. Later, people who like the project can add to the fund, and hosted users who stay can pay it forward for the next person.

The feeling to aim for is "someone did this for me", not "free trial, card required".

## Principles

1. **Self-hosting stays free and first-class.** The hosted plan runs the same code as everyone else. No feature is hosted-only, and the README keeps leading with self-hosting.
2. **Honest about access.** On the hosted plan, Hamish could see your data. The website already says so ("We could, and every access would show in your log"). Every word about privacy on the hosted plan has to stay that plain.
3. **Leaving is easy.** A hosted user can export everything, or move to running it themselves, at any time, and their data is never held back because a fund ran out or a payment failed.
4. **The fund is visible.** Anyone can see what went in, what was spent, what is set aside for people already signed up, and what's left. Spending is split into AWS costs and Hamish's fee, so nobody has to guess how much of the fund pays him. Only totals are shown, never anything about one person.
5. **Open to apply, approved by hand.** Anyone can ask for a hosted place, and Hamish approves each person himself before an account is made or any money is set aside for them.

## How it fits the repo today

What already lines up:

- **The site describes it as planned.** The home page offers two ways to have a store, and `setup.html#hosted` says how this one would work, that it isn't open, and that Hamish could see the data. It takes no sign-ups or money. People can leave an email address to hear when it opens (decision 76). The "kept updated" option is no longer on the site.
- **Google sign-in already exists.** `docs/web-access.md` covers a dashboard and Claude and ChatGPT connecting over OAuth, with no terminal. A hosted user would live entirely on that path.
- **Costs are already watched per deployment.** Each stack has a spending alert (`infra/budget-stack.ts`, default US$5 a month), which is the starting point for capping what one hosted user can draw.
- **Status reports to GitHub already exist** (decision 37), which is a pattern a public fund page could reuse for totals.

What doesn't fit yet:

- **It is built for one person per deployment.** One owner token, one `webOwner` Google address, and fixed Athena and Glue names (decision 47) mean one stack per AWS account. Hosting many people means either many accounts or a rewrite to multi-tenant. See the recommendation below.
- **Decision 43 says the maintainer never gets a role in anyone's account.** That holds for self-hosting and the "kept updated" tier and must stay true there. The hosted plan is the one place it can't hold, because Hamish holds the data. It needs its own numbered decision that says so, scoped to the hosted plan only, so the two can't blur.
- **Setup assumes a terminal.** Tokens are made with `pm tokens new` on your own machine, and the iPhone Shortcut needs an ingest token. A hosted user has no terminal, and Hamish making their tokens would mean he has seen them. They'd need to make and copy tokens from their own signed-in dashboard.
- **Each user brings their own Google client today** (`scripts/connect-google.mjs`). Hosted users would sign in through one shared client that Hamish runs.
- **"Every access would show in your log" isn't built.** Nothing shows a user when the operator's role was used in their account.
- **There's no export button for a non-technical user.** `pm facts export` and reading the raw files assume the CLI.
- **There's no fund, ledger or billing of any kind**, and nothing that tracks cost per hosted user.
- **There's no way to apply.** Open sign-up with manual approval needs a short application (a name, an email address, maybe a line on why) and a queue Hamish can approve or turn down from. The application asks for nothing about health or memories: those only arrive once someone is approved and has their own account.

## Recommended shape (my suggestion, not decided)

**One AWS account per hosted user, in an AWS Organization that Hamish runs.** Each account runs the normal stack, unchanged. This keeps one codebase, keeps the single-owner security model, and gives the fund an exact cost per person, because AWS bills each member account separately. It also gives the best way out: a member account can leave an Organization and become a standalone account the user owns and pays for themselves, so "move to self-hosting" could mean taking the whole account with them rather than copying data. I haven't verified how smooth that hand-over is in practice; it needs a trial with a test account.

The alternative, many users in one stack, means rewriting every place the code assumes one owner, and one bug could show one person's memory to another. I'd avoid it.

**The fund as a ledger with reservations.**

- When someone joins, the fund sets aside their whole allowance straight away (for example "AWS costs for your first N months, up to US$X"), so a later sign-up can never spend money promised to an earlier one.
- The fund pays each user's actual AWS costs plus Hamish's fee from that allowance each month. Unused money goes back to the pool when the allowance ends.
- The fee is a fixed, published amount per user per month, so the ledger can show it as its own line.
- The public page shows: put in by Hamish, given by others, spent on AWS, paid to Hamish as fees, set aside, available, and how many people it has helped.
- When the available balance can't cover a full allowance, new hosted sign-ups pause or join a waitlist. Self-hosting is always open.

**When someone's funded months end,** they get notice ahead of time and three choices: start paying, move to running it themselves, or export everything and have their copy deleted. Doing nothing never deletes data straight away.

## Decisions to make, in order

1. ~~Is US$200 a shared pool, or a credit for each user?~~ **Decided 19/12/2026: one shared pool.** Every hosted user draws from the same US$200, and their allowance is set aside from it when they join.
2. **What does a hosted user cost per month?** This is a measurement, not a guess, and it decides how many people US$200 helps. I haven't verified a figure. Two ways to measure, cheapest first:
   - **Your own store as a stand-in.** Your deployment is already one person's full workload. Every resource carries the tag `project=personal-memory`. In the AWS Billing console, activate that tag as a cost allocation tag, wait a full month (tags only count from when they're activated), then read the month in Cost Explorer grouped by service. Until then, filtering Cost Explorer to the store's region gives a rough figure if nothing else runs there.
   - **A test hosted account.** Once there's an Organization, create one member account, deploy the normal stack, run the daily Shortcut and a few sessions for a month, and read that account's line on the bill. This also tests the account set-up and hand-over.
   Record the AWS cost per user per month, and the busiest day, in this doc.
3. ~~What does the fund cover?~~ **Decided 19/12/2026: AWS costs plus Hamish's fee.** The ledger shows the two separately, and the fee needs a fixed published amount (decision 8).
4. ~~How big is each allowance?~~ **Decided 19/12/2026: set the number of funded months once decision 2 has a measured cost.** The allowance is then (AWS cost + fee) × months, set aside from the pool when someone joins, with a dollar cap per person so one heavy user can't take more than their share.
5. ~~Who gets in first?~~ **Decided 19/12/2026: open sign-up, with each person approved by Hamish.** Applications queue until he says yes; the pool's allowance is set aside only at approval. If the pool can't cover another allowance, approvals pause and the queue says so.
6. ~~Is health data in the first version?~~ **Decided 19/12/2026: Apple Health is in from the start.** Because of that, hosted v1 also needs:
   - per-sample health data kept off (`allowRawHealth: false`), as it is for self-hosting, so connected apps get daily summaries only;
   - the existing rule that health data stays out of logs, checked for anything new the hosted plan adds (the application queue, the fund ledger, operator tooling);
   - a written plan for a breach: who you tell, how fast, and what you'd say;
   - advice on privacy law before approving anyone outside New Zealand (see risks).
7. ~~Which currency?~~ **Decided 19/12/2026: US dollars.** The fund, the fee and the public page are in US dollars, the same as AWS bills, so the ledger matches the bills with no exchange rate in between. The page can show a rough NZ dollar figure beside it, labelled as approximate.
8. **What's the fee,** during and after the funded months, and how is it charged once someone pays it themselves? This needs a way to take payments and probably a business structure, which is a separate decision.
9. ~~When to accept donations?~~ **Decided 19/12/2026: only once the public fund page is live**, with a proper way to receive and account for money, and with the page saying plainly that part of each gift pays Hamish's fee. Until then the fund is Hamish's US$200 alone. How money is received is still open.
10. ~~What happens if you stop running the hosted plan?~~ **Decided 19/12/2026: at least 6 months' notice.** In that time each user can take their AWS account over, move to self-hosting, or export everything and have their copy deleted. Funded months already promised are still paid from the pool. This promise goes on the website before anyone is approved.

## Risks and things I think are a bad idea

- **Holding other people's health data is the biggest risk, not the money.** You'd be responsible for keeping it safe and for what happens if it leaks. Privacy law applies to you as the holder, in New Zealand (the Privacy Act 2020, and possibly the Health Information Privacy Code) and in other countries if users live there. I haven't checked how these apply; it's worth advice before taking anyone outside New Zealand, or anyone you don't know personally.
- **Taking donations before there's a proper home for them.** Money given to "a community fund" held in a personal account blurs your money and other people's, and can create tax or trust questions. Seed it yourself first, as you planned, and open donations only once there's a published ledger and a proper way to receive and account for money. A fiscal host for open-source projects might fit; I haven't checked current options.
- **Free credit attracts people who want free compute.** Each hosted account needs a hard cap (an AWS budget that stops spending, not just a warning email) and the existing throttles. Approving each applicant by hand makes this mostly go away.
- **Promising "free for your first months" when the fund can run out.** Reserving each allowance up front fixes this. Without it, the 15th person could find the money gone.
- **The hosted plan quietly becoming the main product.** If it does, self-hosters lose the reason they trust this. The principles above, and keeping the README self-host first, guard against it.
- **Fund money paying your own fee needs saying up front.** Once other people give to the fund, some of their money becomes your income. That's fine if the fund page says so plainly before anyone gives, and shows the fee as its own line. Hiding it inside "running costs" would be the thing that damages trust.
- **Calling it a "donation" or implying it's tax-deductible.** It isn't, unless a registered charity or fiscal host is involved. Words like "chip in" or "pay it forward" avoid promising something that isn't true.

## Not in this proposal

Pricing figures, payment providers, legal structure, and any change to AWS, the site or the stack. Those wait until the decisions above are made.
