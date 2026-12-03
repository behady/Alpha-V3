---
title: Your services and prices
summary: The price list every booking, charge and commission is built on — set it up once, properly.
section: settings
order: 1
roles: Admin
---

This is the most important thing in Settings. Booking reads from it, charges come from it, and dentist commissions and lab fees are calculated off it.

Get it right once and everything downstream is right. Leave it empty and the front desk types prices by hand every single time.

## Where to find it

**Settings → Prices**

![The price sheet, one tab per price list](/help/en/prices-list.png)

The page works like an Excel file. The first tab, **Clinic prices**, is your own price for every treatment. Each company or insurance list is a tab beside it, and **+ New list** at the end adds one.

Type a price straight into its cell — Enter jumps to the next row — and press **Save** at the bottom. Switching tabs with unsaved prices asks first.

On a company tab, an empty cell means that treatment is charged the clinic price.

## Adding a treatment

Press **Add Treatment**.

![The New Treatment form with lab work ticked](/help/en/add-treatment.png)

| Field | Notes |
|---|---|
| **Treatment name** | What the front desk will pick from the list |
| **Price (EGP)** | The standard price. It can still be discounted per booking |
| **Typical duration** | Optional. Fills the appointment length automatically when this treatment is booked |
| **Procedure requires external Lab Work** | Tick if a lab is involved |
| **Estimated lab fee (EGP)** | Only appears once you tick lab work |

Press **Save to List**.

## The lab fee is not decoration

Ticking lab work and entering a fee changes how **every payment for that treatment is split**. The lab's share comes out first, and the dentist's percentage is worked out on what's left.

Leave the lab fee blank on a crown and the clinic silently absorbs the whole lab bill while still paying the dentist commission on the full amount. See *Dentist commission and lab fees* for the arithmetic.

Enter it as what the lab actually charges you, not what you'd like it to be.

## Typical duration is worth filling in

It's marked optional, and it's the field most worth doing anyway. With it set, booking a Root Canal automatically blocks 90 minutes instead of the default 30 — so the calendar tells the truth about how full the day is.

Leave it blank and every treatment books as 30 minutes, which is how a day that looks half-empty turns out to be overbooked.

## Changing a price later

Type the new price in its cell and press **Save** (the pencil on the row opens the other details). **Changing a price does not change anything already charged** — past treatments keep the price they were booked at.

That's correct, and it's worth knowing: raising your crown price today doesn't retrospectively raise what last month's patients owe.

## Raising or lowering every price at once

For the yearly price rise, or a company's new contract, press **Raise / lower prices** in the header of the sheet.

1. Pick the list — clinic prices, or one company's list.
2. Choose **Raise** or **Lower**, then a **percent** or a **fixed amount**, and type the number.
3. Every treatment shows its old price and its new one. Untick any you want left as they are.
4. Press **Approve**. **Cancel** changes nothing.

New prices are rounded to the nearest 10. Free treatments are left alone unless you tick them, and a price is never lowered to zero.

## The kinds of price list

- **Clinic prices** — your own price. A patient is charged from it unless another list is picked.
- **A second list for your own patients** — a VIP list, for example, with its own prices.
- **A company list** — a contract company such as GASCO, with the prices you agreed. An empty cell means the clinic price.
- **A branch list** — belongs to one branch. The branch's name shows beside the tab, and treatments added at that branch start on it.

Insurers that work by approval paper (MetLife, NextCare, AXA) have **no price list**. Their price comes on the approval itself.

## Adding a price list

Press **+ New list** at the end of the tabs.

1. Type the list's name, or the company's.
2. **Branch** — leave it on all branches, or pick one branch and the list is that branch's only.
3. **Start fresh** gives an empty list you add treatments to. **A copy** takes another list's treatments and prices.
4. If it is a company's list, choose **Yes, a company**. Press **Create**.

Three ways to fill it:

- **Type** each price in its cell and press **Save**.
- **Tools** — for a company whose prices are a fixed discount off yours. Type the percentage, press **Fill**, check the cells, then **Save**.
- **Import Excel** — upload the price file the company sent. Each price is matched to its treatment, and you see the result before anything is saved.

## Picking the list while you work

Wherever a treatment is added — the booking window under **Service → Add Procedure**, the visit's money tab, or the patient's file — the **Price list** is already chosen: the branch's own list if it has one, otherwise the clinic prices. Pick another list there and the price follows it.

To stop someone changing the list, open **Settings → Staff & logins**, press **Permissions** beside their name, and switch off **Choose a different price list**. They then work from the list picked for them. Choosing a company as the payer still uses that company's prices.

## Downloading your prices as Excel

Press **Download Excel** in the header of the sheet. The file has one sheet per price list, like the tabs. Print it, or send a company its own sheet.

## What's next

Setting the hours the clinic actually works.
