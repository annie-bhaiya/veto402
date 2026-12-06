---
name: veto402
description: An operator interface for checking payments and reviewing requests.
colors:
  lime: "#dff586"
  olive-ink: "#374815"
  navy: "#222a40"
  navy-text: "#f6f4ea"
  navy-muted: "#c0c6d4"
  navy-line: "#525c72"
  policy-blue: "#e8ebf6"
  network-blue: "#e3e9fb"
  network-ink: "#344777"
  parchment: "#f1f0e9"
  paper: "#fcfbf7"
  inset-paper: "#eeede5"
  ink: "#1b2232"
  muted-ink: "#51586a"
  divider: "#d3d2ca"
  review-ink: "#754611"
  review-wash: "#f7e6ce"
  cleared-ink: "#285627"
  cleared-wash: "#e2f2d7"
  blocked-ink: "#982938"
  blocked-wash: "#f8e2e4"
typography:
  display:
    fontFamily: "Instrument Sans, system-ui, sans-serif"
    fontSize: "3.5rem"
    fontWeight: 700
    lineHeight: 1.01
    letterSpacing: "-.04em"
  headline:
    fontFamily: "Instrument Sans, system-ui, sans-serif"
    fontSize: "1.4rem"
    fontWeight: 700
    lineHeight: 1.18
    letterSpacing: "-.027em"
  body:
    fontFamily: "Instrument Sans, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.54
  data:
    fontFamily: "Cascadia Code, SFMono-Regular, Consolas, monospace"
    fontSize: ".9rem"
  amount:
    fontFamily: "Instrument Sans, system-ui, sans-serif"
    fontSize: "3.6rem"
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: "-.035em"
    fontFeature: '"tnum"'
rounded:
  field: ".55rem"
  control: ".58rem"
  panel: "16px"
  status: "1rem"
  network: "30px"
spacing:
  inline-gap: ".45rem"
  panel-gap: "1rem"
  panel-padding: "clamp(1rem, 2.8vw, 1.65rem)"
components:
  button-primary:
    backgroundColor: "{colors.lime}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: ".55rem .85rem"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: ".55rem .85rem"
  address-field:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.data}"
    rounded: "{rounded.field}"
    padding: ".66rem .77rem"
  active-nav:
    backgroundColor: "{colors.lime}"
    textColor: "{colors.ink}"
    rounded: ".57rem"
    padding: ".55rem .72rem"
  network-chip:
    backgroundColor: "{colors.network-blue}"
    textColor: "{colors.network-ink}"
    rounded: "{rounded.network}"
    padding: ".45rem .64rem"
  status-review:
    backgroundColor: "{colors.review-wash}"
    textColor: "{colors.review-ink}"
    rounded: "{rounded.status}"
    padding: ".28rem .58rem"
  work-panel:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "{spacing.panel-padding}"
  fee-quote:
    backgroundColor: "{colors.navy}"
    textColor: "{colors.navy-text}"
    rounded: "{rounded.panel}"
    padding: "{spacing.panel-padding}"
  workflow-ledger:
    backgroundColor: "{colors.navy}"
    textColor: "{colors.navy-text}"
    rounded: "{rounded.panel}"
    padding: "{spacing.panel-padding}"
---

## Overview

**Creative North Star: "A clear payment desk"**

Operators can see who pays whom, what the check costs, and which decision comes next. Warm paper holds the working forms and review queue. Navy gives the fee and walkthrough ledger a distinct place in the scan.

**Key Characteristics:**

- Visible From and To fields and currency labels
- Lime for the primary action and active navigation
- Native disclosures for exact protocol details

## Colors

Use parchment for the page, paper for the main work, and inset paper to group related fields. Navy carries the header, fee quote, and walkthrough ledger. Use pale blue for network chips and policy context. Pair every colored decision state with a written label.

## Typography

Instrument Sans serves headings, labels, and body copy. Keep addresses, commands, and check references in monospace and allow long strings to wrap. Use tabular figures on quoted and ledger amounts. Keep the currency beside the number.

## Layout

The desktop shell caps at 1216px. The scan, treasury, and walkthrough use a 1.55-to-1 split with a 1rem gap. On desktop, the scan form leads and the fee sits at the top of the right column. At 850px and below, the scan and treasury stack, and the scan shows a compact HBAR fee above the payment inputs. The walkthrough stacks at 800px. At 620px the header moves navigation to its own row, and scan support panels stack. On smaller screens the ready quote receives focus after it arrives.

## Elevation & Depth

Tonal surfaces and thin rules create depth. Use rules between queue entries and ledger rows, with the dark surfaces carrying their own muted dividers.

## Shapes

Use softly rounded panels and compact controls. The inset payment route groups From and To vertically. Pills label networks and decisions, while the leading dot adopts the label color.

## Components

- **Actions and fields** Use lime for the primary action and a bordered quiet button for supporting actions. Keep fields at least 44px high. Use a visible olive focus outline on paper and a lime outline on navy.
- **Fee quote and ledger** Put the HBAR fee and Hedera Testnet context at the top of the quote. Group walkthrough transfers by purpose and currency, with sender, recipient, amount, and state readable in each row.
- **Payment route** When a known payment contract forwards the money, show the supplier receiving account on its own line. In the review queue, show that account in the summary and put the forwarding contract address in a disclosure.
- **Review queue** Lead Treasury with payment requests, waiting periods, and available owner actions. Place policy limits alongside the queue and detailed permissions in a disclosure.
- **Disclosures** Keep required inputs and deadlines in view. Use labeled disclosures for optional transaction settings, account addresses, receipts, and deployed-rule evidence.
