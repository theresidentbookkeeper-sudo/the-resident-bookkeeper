// TRB payment details for quotations and invoices.
// Naira documents list every naira account; US dollar and other foreign-currency documents list every dollar account.
(function () {
  const e = (s) => String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[m]));
  const SYM = { NGN: "₦", USD: "$", GBP: "£", CAD: "C$", AUD: "A$" };
  const fmt = (n, c) => (SYM[c] || (c ? c + " " : "")) + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function accounts(biz, cur) {
    biz = biz || {};
    const pa = biz.payment_accounts || null;
    const naira = (cur || "NGN") === "NGN";
    if (pa) return (naira ? pa.ngn : pa.foreign) || [];
    // Fallback to the older single-account fields
    if (naira) return biz.account_number ? [{ bank: biz.bank_name, account_name: biz.account_name, account_number: biz.account_number, currency: "NGN" }] : [];
    return biz.usd_account_number ? [{ bank: biz.usd_bank_name, account_name: biz.usd_account_name, account_number: biz.usd_account_number, currency: "USD", routing_number: biz.usd_routing_number, account_type: biz.usd_account_type, bank_address: biz.usd_bank_address }] : [];
  }

  function otherNote(cur) {
    return cur && !["NGN", "USD"].includes(cur)
      ? "Payments for " + cur + " amounts are received in US dollars. We will confirm the US dollar amount before you pay."
      : "";
  }

  function html(biz, cur) {
    const list = accounts(biz, cur);
    if (!list.length) return "Contact us at " + e((biz && biz.email) || "info@residentbookkeeper.com") + " for payment details.";
    const blocks = list.map((a, i) =>
      '<div style="' + (i ? "margin-top:10px;padding-top:10px;border-top:1px dashed #e0d4c2" : "") + '">' +
      "<b>" + e(a.bank) + "</b>" +
      "<br>Account name: " + e(a.account_name) +
      "<br>Account number: <b>" + e(a.account_number) + "</b>" +
      (a.routing_number ? "<br>Routing number (ACH): " + e(a.routing_number) : "") +
      (a.account_type ? "<br>Account type: " + e(a.account_type) : "") +
      (a.bank_address ? "<br>Bank address: " + e(a.bank_address) : "") +
      (a.note ? '<br><span style="color:#6b635b">' + e(a.note) + "</span>" : "") +
      "</div>").join("");
    const note = otherNote(cur);
    return (list.length > 1 ? '<div style="color:#6b635b;margin-bottom:8px">Pay into any one of these accounts:</div>' : "") + blocks + (note ? '<div style="margin-top:10px;color:#6b635b">' + e(note) + "</div>" : "");
  }

  function text(biz, cur) {
    const list = accounts(biz, cur);
    if (!list.length) return "";
    const lines = list.map((a) =>
      a.bank + "\nAccount name: " + a.account_name + "\nAccount number: " + a.account_number +
      (a.routing_number ? "\nRouting number (ACH): " + a.routing_number : "") +
      (a.account_type ? "\nAccount type: " + a.account_type : "") +
      (a.bank_address ? "\nBank address: " + a.bank_address : ""));
    const note = otherNote(cur);
    return "Payment details" + (list.length > 1 ? " (pay into any one account)" : "") + ":\n\n" + lines.join("\n\n") + (note ? "\n\n" + note : "");
  }

  function quoteNumber(q) {
    const y = (q.created_at || new Date().toISOString()).slice(0, 4);
    return "QUO-" + y + "-" + String(q.id || "").replace(/-/g, "").slice(0, 6).toUpperCase();
  }

  // Opens a printable quotation in a new tab.
  function openQuote(biz, q, lead) {
    biz = biz || {}; lead = lead || {};
    const c = q.currency || "NGN", num = quoteNumber(q);
    const issued = (q.created_at || new Date().toISOString()).slice(0, 10);
    const valid = new Date(new Date(issued + "T00:00:00Z").getTime() + 30 * 864e5).toISOString().slice(0, 10);
    const logo = location.origin + "/assets/trb-logo-primary.svg";
    const scope = e(q.scope || "").replace(/\n/g, "<br>");
    const doc = '<!doctype html><html><head><meta charset="utf-8"><title>' + e(num) + ' · The Resident Bookkeeper</title><style>body{font-family:Helvetica,Arial,sans-serif;color:#14110E;margin:0;background:#f4efe6}.doc{max-width:800px;margin:24px auto;background:#fff;padding:44px 48px;border-top:8px solid #B8112B}.top{display:flex;justify-content:space-between;gap:20px}.muted{color:#6b635b}.small{font-size:12.5px;line-height:1.55}h1{color:#B8112B;margin:0;font-size:34px;letter-spacing:.04em}table{width:100%;border-collapse:collapse;margin-top:22px;font-size:14px}th{text-align:left;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#6b635b;border-bottom:2px solid #14110E;padding:8px 6px}td{padding:10px 6px;border-bottom:1px solid #e7ded0;vertical-align:top}.r{text-align:right}.grand td{font-size:17px;font-weight:700;border-top:2px solid #14110E;border-bottom:0;padding-top:10px}.box{margin-top:26px;display:flex;gap:24px}.box>div{flex:1;background:#faf6ee;border:1px solid #e7ded0;border-radius:10px;padding:14px 16px}.tag{margin-top:30px;text-align:center;color:#9A7426;font-size:12px;letter-spacing:.12em}.bar{text-align:center;margin:16px}.bar button{font:600 14px Helvetica,Arial;padding:10px 18px;border-radius:8px;border:0;background:#B8112B;color:#fff;cursor:pointer}@media(max-width:640px){.doc{padding:28px 20px}.top,.box{flex-direction:column}}@media print{body{background:#fff}.doc{margin:0;max-width:none}.bar{display:none}}</style></head><body>' +
      '<div class="bar"><button onclick="print()">Print or save as PDF</button></div><div class="doc"><div class="top"><div><img src="' + logo + '" alt="The Resident Bookkeeper" style="height:64px;width:auto;display:block"><div class="small muted" style="margin-top:10px">THERESIDENTBOOKKEEPER LTD · RC 9906291<br>' + e(biz.address || "") + "<br>" + e(biz.phone || "") + (biz.email ? " · " + e(biz.email) : "") + "<br>residentbookkeeper.com" + (biz.tin ? "<br>TIN: " + e(biz.tin) : "") + "</div></div>" +
      '<div style="text-align:right"><h1>QUOTATION</h1><div class="small" style="margin-top:8px"><b>' + e(num) + "</b><br>Date " + e(issued) + "<br>Valid until " + e(valid) + "</div></div></div>" +
      '<div style="margin-top:26px"><div class="small muted" style="text-transform:uppercase;letter-spacing:.08em">Prepared for</div><div style="font-weight:700;font-size:16px;margin-top:4px">' + e(lead.business_name || lead.company || lead.name || "") + '</div><div class="small">' + [lead.business_name || lead.company ? lead.name : "", lead.email, lead.phone, q.country].filter(Boolean).map(e).join("<br>") + "</div></div>" +
      '<table><thead><tr><th>Package and scope</th><th class="r">Amount</th></tr></thead><tbody><tr><td><b>' + e(q.package || "Bookkeeping services") + '</b><div class="small" style="margin-top:6px">' + scope + '</div></td><td class="r">' + fmt(q.amount, c) + '</td></tr><tr class="grand"><td>Total</td><td class="r">' + fmt(q.amount, c) + "</td></tr></tbody></table>" +
      '<div class="box"><div class="small"><div style="font-weight:700;margin-bottom:6px;color:#B8112B">PAYMENT DETAILS</div>' + html(biz, c) + "<br><b>Reference:</b> " + e(num) + '</div><div class="small"><div style="font-weight:700;margin-bottom:6px;color:#B8112B">NEXT STEPS</div>To accept, reply to this quotation or message us on WhatsApp at ' + e(biz.phone || "0802 600 0078") + ". We will send an invoice and start once payment is received. Your books are kept by our bookkeeping team and every file is reviewed before it reaches you.</div></div>" +
      '<div class="tag">ACCURATE RECORDS · SMARTER DECISIONS · STRONGER BUSINESS</div></div></body></html>';
    const w = window.open("", "_blank");
    if (!w) return false;
    w.document.open(); w.document.write(doc); w.document.close();
    return true;
  }

  window.TRBPay = { accounts, html, text, openQuote, quoteNumber };
})();
