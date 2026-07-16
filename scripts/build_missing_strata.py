#!/usr/bin/env python3
"""Curated core lists for the two strata whose research agents were cut off by the session
limit: international government portals and banking/finance. Canonical, well-known domains
only (source=curated-kb). US federal government is covered separately by the CISA dotgov
registry; these are the international-government and global-finance cores."""
import csv, os

OUT = os.path.join(os.path.dirname(__file__), "..", "targets", "strata")

# (domain, sub_sector, jurisdiction)
GOV = [
 ("gov.uk","national-portal","GB"),("parliament.uk","parliament","GB"),("gchq.gov.uk","security","GB"),
 ("ncsc.gov.uk","cyber","GB"),("hmrc.gov.uk","tax","GB"),("nhs.uk","health","GB"),("bankofengland.co.uk","central-bank","GB"),
 ("australia.gov.au","national-portal","AU"),("ato.gov.au","tax","AU"),("asd.gov.au","security","AU"),
 ("cyber.gov.au","cyber","AU"),("dfat.gov.au","foreign","AU"),("health.gov.au","health","AU"),
 ("canada.ca","national-portal","CA"),("cra-arc.gc.ca","tax","CA"),("cyber.gc.ca","cyber","CA"),
 ("international.gc.ca","foreign","CA"),("cse-cst.gc.ca","security","CA"),
 ("govt.nz","national-portal","NZ"),("ird.govt.nz","tax","NZ"),("gcsb.govt.nz","security","NZ"),
 ("ncsc.govt.nz","cyber","NZ"),("mfat.govt.nz","foreign","NZ"),("health.govt.nz","health","NZ"),
 ("bund.de","national-portal","DE"),("bsi.bund.de","cyber","DE"),("bundesbank.de","central-bank","DE"),
 ("auswaertiges-amt.de","foreign","DE"),("bundestag.de","parliament","DE"),
 ("gouvernement.fr","national-portal","FR"),("service-public.fr","services","FR"),("ssi.gouv.fr","cyber","FR"),
 ("impots.gouv.fr","tax","FR"),("diplomatie.gouv.fr","foreign","FR"),("banque-france.fr","central-bank","FR"),
 ("gov.it","national-portal","IT"),("agid.gov.it","cyber","IT"),("bancaditalia.it","central-bank","IT"),
 ("esteri.it","foreign","IT"),
 ("lamoncloa.gob.es","national-portal","ES"),("agenciatributaria.es","tax","ES"),("bde.es","central-bank","ES"),
 ("exteriores.gob.es","foreign","ES"),("incibe.es","cyber","ES"),
 ("government.nl","national-portal","NL"),("belastingdienst.nl","tax","NL"),("ncsc.nl","cyber","NL"),
 ("dnb.nl","central-bank","NL"),("rijksoverheid.nl","services","NL"),
 ("regjeringen.no","national-portal","NO"),("skatteetaten.no","tax","NO"),("nsm.no","security","NO"),("norges-bank.no","central-bank","NO"),
 ("government.se","national-portal","SE"),("skatteverket.se","tax","SE"),("riksbank.se","central-bank","SE"),("msb.se","cyber","SE"),
 ("valtioneuvosto.fi","national-portal","FI"),("vero.fi","tax","FI"),("suomenpankki.fi","central-bank","FI"),
 ("stm.dk","national-portal","DK"),("skat.dk","tax","DK"),("nationalbanken.dk","central-bank","DK"),
 ("admin.ch","national-portal","CH"),("ncsc.admin.ch","cyber","CH"),("snb.ch","central-bank","CH"),("eda.admin.ch","foreign","CH"),
 ("bund.de","national-portal","AT"),("oesterreich.gv.at","national-portal","AT"),("oenb.at","central-bank","AT"),
 ("belgium.be","national-portal","BE"),("nbb.be","central-bank","BE"),
 ("gov.ie","national-portal","IE"),("revenue.ie","tax","IE"),("centralbank.ie","central-bank","IE"),
 ("gov.pl","national-portal","PL"),("nbp.pl","central-bank","PL"),
 ("gov.pt","national-portal","PT"),("bportugal.pt","central-bank","PT"),
 ("kremlin.ru","national-portal","RU"),("cbr.ru","central-bank","RU"),("mid.ru","foreign","RU"),
 ("gov.cn","national-portal","CN"),("pbc.gov.cn","central-bank","CN"),("mfa.gov.cn","foreign","CN"),("mof.gov.cn","finance","CN"),
 ("japan.go.jp","national-portal","JP"),("nta.go.jp","tax","JP"),("boj.or.jp","central-bank","JP"),
 ("mofa.go.jp","foreign","JP"),("nisc.go.jp","cyber","JP"),("digital.go.jp","digital","JP"),
 ("korea.go.kr","national-portal","KR"),("nts.go.kr","tax","KR"),("bok.or.kr","central-bank","KR"),("mofa.go.kr","foreign","KR"),
 ("india.gov.in","national-portal","IN"),("incometax.gov.in","tax","IN"),("rbi.org.in","central-bank","IN"),
 ("mea.gov.in","foreign","IN"),("cert-in.org.in","cyber","IN"),
 ("gov.sg","national-portal","SG"),("iras.gov.sg","tax","SG"),("mas.gov.sg","central-bank","SG"),("csa.gov.sg","cyber","SG"),
 ("malaysia.gov.my","national-portal","MY"),("bnm.gov.my","central-bank","MY"),
 ("indonesia.go.id","national-portal","ID"),("bi.go.id","central-bank","ID"),
 ("go.th","national-portal","TH"),("bot.or.th","central-bank","TH"),
 ("gov.ph","national-portal","PH"),("bsp.gov.ph","central-bank","PH"),
 ("gov.vn","national-portal","VN"),("sbv.gov.vn","central-bank","VN"),
 ("gov.il","national-portal","IL"),("boi.org.il","central-bank","IL"),("gov.il","cyber","IL"),("mfa.gov.il","foreign","IL"),
 ("my.gov.sa","national-portal","SA"),("sama.gov.sa","central-bank","SA"),("mofa.gov.sa","foreign","SA"),
 ("u.ae","national-portal","AE"),("centralbank.ae","central-bank","AE"),("mofa.gov.ae","foreign","AE"),
 ("gov.tr","national-portal","TR"),("tcmb.gov.tr","central-bank","TR"),("mfa.gov.tr","foreign","TR"),
 ("gov.za","national-portal","ZA"),("sars.gov.za","tax","ZA"),("resbank.co.za","central-bank","ZA"),
 ("gov.br","national-portal","BR"),("bcb.gov.br","central-bank","BR"),("gov.br","tax","BR"),
 ("gob.mx","national-portal","MX"),("banxico.org.mx","central-bank","MX"),
 ("argentina.gob.ar","national-portal","AR"),("bcra.gob.ar","central-bank","AR"),
 ("gob.cl","national-portal","CL"),("bcentral.cl","central-bank","CL"),
 ("gov.co","national-portal","CO"),("banrep.gov.co","central-bank","CO"),
 ("gov.ua","national-portal","UA"),("bank.gov.ua","central-bank","UA"),("mfa.gov.ua","foreign","UA"),
 ("europa.eu","eu-institution","EU"),("ec.europa.eu","eu-institution","EU"),("europarl.europa.eu","eu-institution","EU"),
 ("consilium.europa.eu","eu-institution","EU"),("ecb.europa.eu","central-bank","EU"),("enisa.europa.eu","cyber","EU"),
 ("eeas.europa.eu","foreign","EU"),("curia.europa.eu","courts","EU"),
]

# (domain, sub_sector, jurisdiction). G-SIBs per FSB 2024 list; majors/exchanges/cards/central-banks curated.
FIN = [
 # ---- FSB G-SIBs (2024) ----
 ("jpmorganchase.com","g-sib","US"),("bankofamerica.com","g-sib","US"),("citigroup.com","g-sib","US"),
 ("hsbc.com","g-sib","GB"),("agricbank.com","g-sib","CN"),("boc.cn","g-sib","CN"),("icbc.com.cn","g-sib","CN"),
 ("ccb.com","g-sib","CN"),("bnpparibas.com","g-sib","FR"),("goldmansachs.com","g-sib","US"),
 ("bpce.fr","g-sib","FR"),("wellsfargo.com","g-sib","US"),("mufg.jp","g-sib","JP"),("ubs.com","g-sib","CH"),
 ("bankofchina.com","g-sib","CN"),("barclays.com","g-sib","GB"),("credit-agricole.com","g-sib","FR"),
 ("db.com","g-sib","DE"),("mizuhogroup.com","g-sib","JP"),("morganstanley.com","g-sib","US"),
 ("santander.com","g-sib","ES"),("smfg.co.jp","g-sib","JP"),("societegenerale.com","g-sib","FR"),
 ("bnymellon.com","g-sib","US"),("groupbpce.com","g-sib","FR"),("ing.com","g-sib","NL"),
 ("rbc.com","g-sib","CA"),("standardchartered.com","g-sib","GB"),("statestreet.com","g-sib","US"),
 ("td.com","g-sib","CA"),
 # ---- other major banks ----
 ("usbank.com","major-bank","US"),("pnc.com","major-bank","US"),("capitalone.com","major-bank","US"),
 ("truist.com","major-bank","US"),("scotiabank.com","major-bank","CA"),("bmo.com","major-bank","CA"),
 ("cibc.com","major-bank","CA"),("commbank.com.au","major-bank","AU"),("nab.com.au","major-bank","AU"),
 ("anz.com","major-bank","AU"),("westpac.com.au","major-bank","AU"),("lloydsbank.com","major-bank","GB"),
 ("natwest.com","major-bank","GB"),("commerzbank.com","major-bank","DE"),("unicredit.eu","major-bank","IT"),
 ("intesasanpaolo.com","major-bank","IT"),("bbva.com","major-bank","ES"),("caixabank.com","major-bank","ES"),
 ("nordea.com","major-bank","FI"),("danskebank.com","major-bank","DK"),("dnb.no","major-bank","NO"),
 ("seb.se","major-bank","SE"),("kbc.com","major-bank","BE"),("rabobank.com","major-bank","NL"),
 ("creditsuisse.com","major-bank","CH"),("juliusbaer.com","major-bank","CH"),("sberbank.ru","major-bank","RU"),
 ("dbs.com","major-bank","SG"),("ocbc.com","major-bank","SG"),("uob.com.sg","major-bank","SG"),
 ("maybank.com","major-bank","MY"),("bangkokbank.com","major-bank","TH"),("hdfcbank.com","major-bank","IN"),
 ("icicibank.com","major-bank","IN"),("sbi.co.in","major-bank","IN"),("axisbank.com","major-bank","IN"),
 ("kbstar.com","major-bank","KR"),("shinhan.com","major-bank","KR"),("itau.com.br","major-bank","BR"),
 ("bradesco.com.br","major-bank","BR"),("santander.com.br","major-bank","BR"),("banorte.com","major-bank","MX"),
 ("emiratesnbd.com","major-bank","AE"),("qnb.com","major-bank","QA"),("alrajhibank.com.sa","major-bank","SA"),
 ("standardbank.com","major-bank","ZA"),("fnb.co.za","major-bank","ZA"),("absa.africa","major-bank","ZA"),
 ("akbank.com","major-bank","TR"),("garantibbva.com.tr","major-bank","TR"),
 # ---- exchanges ----
 ("nyse.com","exchange","US"),("nasdaq.com","exchange","US"),("cmegroup.com","exchange","US"),
 ("cboe.com","exchange","US"),("theice.com","exchange","US"),("londonstockexchange.com","exchange","GB"),
 ("euronext.com","exchange","EU"),("deutsche-boerse.com","exchange","DE"),("six-group.com","exchange","CH"),
 ("jpx.co.jp","exchange","JP"),("hkex.com.hk","exchange","HK"),("sse.com.cn","exchange","CN"),
 ("szse.cn","exchange","CN"),("nseindia.com","exchange","IN"),("bseindia.com","exchange","IN"),
 ("asx.com.au","exchange","AU"),("tmx.com","exchange","CA"),("b3.com.br","exchange","BR"),
 ("jse.co.za","exchange","ZA"),("krx.co.kr","exchange","KR"),("set.or.th","exchange","TH"),("sgx.com","exchange","SG"),
 # ---- card networks / payments ----
 ("visa.com","payments","US"),("mastercard.com","payments","US"),("americanexpress.com","payments","US"),
 ("discover.com","payments","US"),("paypal.com","payments","US"),("stripe.com","payments","US"),
 ("squareup.com","payments","US"),("adyen.com","payments","NL"),("fiserv.com","payments","US"),
 ("fisglobal.com","payments","US"),("worldpay.com","payments","GB"),("unionpayintl.com","payments","CN"),
 ("global.jcb","payments","JP"),("wise.com","payments","GB"),("revolut.com","payments","GB"),
 # ---- central banks (supranational) ----
 ("bis.org","central-bank","INT"),("imf.org","central-bank","INT"),("federalreserve.gov","central-bank","US"),
]

def write(name, sector, rows, source):
    seen=set(); out=[]
    for dom, sub, jur in rows:
        if dom in seen: continue
        seen.add(dom)
        out.append({"domain":dom,"sector":sector,"sub_sector":sub,"jurisdiction":jur,"source":source,"notes":""})
    path=os.path.join(OUT, name)
    with open(path,"w",newline="") as f:
        w=csv.DictWriter(f,fieldnames=["domain","sector","sub_sector","jurisdiction","source","notes"]); w.writeheader(); w.writerows(out)
    print(f"wrote {name}: {len(out)} rows")

write("government-intl.csv","government",GOV,"curated-kb")
write("finance.csv","finance",FIN,"curated-kb")
