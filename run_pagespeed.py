import asyncio
import json
import os
import re
import sys
import time
import base64
from urllib.parse import quote
from playwright.async_api import async_playwright


def strip_form_factor(url_str: str) -> str:
    if not url_str:
        return url_str
    cleaned = re.sub(
        r'([?&])form_factor=(mobile|desktop)(&|$)',
        lambda m: m.group(1) if m.group(3) == '&' else '',
        url_str,
        flags=re.IGNORECASE,
    )
    return cleaned.rstrip('?&')


def with_form_factor(url_str: str, factor: str) -> str:
    cleaned = strip_form_factor(url_str)
    if not cleaned:
        return cleaned
    sep = "&" if "?" in cleaned else "?"
    return f"{cleaned}{sep}form_factor={factor}"

async def audit(target_url: str, strategy: str = "both", timezone_id: str = "Asia/Kolkata"):
    start = time.time()
    result = {
        "success": False,
        "url": target_url,
        "pageName": "Home page",
        "mobile": {
            "performance": 0,
            "accessibility": 0,
            "bestPractices": 0,
            "seo": 0,
            "totalBlockingTime": 0,
            "reportUrl": "",
            "screenshotData": None
        },
        "desktop": {
            "performance": 0,
            "accessibility": 0,
            "bestPractices": 0,
            "seo": 0,
            "totalBlockingTime": 0,
            "reportUrl": "",
            "screenshotData": None
        }
    }

    want_mobile = strategy in ("mobile", "both")
    want_desktop = strategy in ("desktop", "both")

    async with async_playwright() as p:
        chrome_path = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
        launch_kwargs = {
            "headless": True,
            "args": [
                "--disable-blink-features=AutomationControlled",
                "--no-sandbox",
                "--disable-dev-shm-usage",
                "--force-device-scale-factor=1"
            ],
        }
        if os.path.exists(chrome_path):
            launch_kwargs["executable_path"] = chrome_path

        browser = await p.chromium.launch(**launch_kwargs)
        context = await browser.new_context(
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
            viewport={"width": 1440, "height": 900},
            device_scale_factor=1,
            timezone_id=timezone_id or "Asia/Kolkata",
            locale="en-US"
        )
        page = await context.new_page()
        await page.set_viewport_size({"width": 1440, "height": 900})

        encoded = quote(target_url, safe="")
        init_url = (
            f"https://pagespeed.web.dev/analysis?url={encoded}"
            if strategy == "both"
            else f"https://pagespeed.web.dev/analysis?url={encoded}&form_factor={strategy}"
        )

        rate_limited = {"hit": False}

        def on_response(resp):
            try:
                if "pagespeed.web.dev" in resp.url and "batchexecute" in resp.url and resp.status == 429:
                    rate_limited["hit"] = True
            except Exception:
                pass

        page.on("response", on_response)

        try:
            await page.goto(init_url, wait_until="commit", timeout=60000)

            # Helper to wait for gauges and preview thumbnail (fails fast on 429 or error banner)
            async def wait_for_scores_and_thumbnail(tab_selector=None):
                ready = False
                for _ in range(60):
                    if rate_limited["hit"]:
                        result["rateLimited"] = True
                        raise Exception("pagespeed.web.dev returned 429 rate limit")

                    await asyncio.sleep(2)
                    eval_res = await page.evaluate('''(tabSel) => {
                        if (tabSel) {
                            const tab = document.querySelector(tabSel);
                            if (tab && tab.getAttribute("aria-selected") !== "true") {
                                // Still check for page-level error banners
                                const txt = document.body ? document.body.innerText : "";
                                if (/Unable to resolve|Something went wrong|Too many requests|Quota exceeded|Lighthouse returned error|FAILED_DOCUMENT_REQUEST/i.test(txt)) {
                                    return { ready: false, error: txt.slice(0, 400) };
                                }
                                return { ready: false, error: null };
                            }
                        }
                        const gauges = Array.from(document.querySelectorAll(".lh-gauge__percentage"));
                        const visible = gauges.filter(g => {
                            const r = g.getBoundingClientRect();
                            return r.width > 0 && r.height > 0 && window.getComputedStyle(g).display !== 'none' && g.innerText.trim().length > 0;
                        });
                        if (visible.length < 4) {
                            const txt = document.body ? document.body.innerText : "";
                            if (/Unable to resolve|Something went wrong|Too many requests|Quota exceeded|Lighthouse returned error|FAILED_DOCUMENT_REQUEST/i.test(txt)) {
                                return { ready: false, error: txt.slice(0, 400) };
                            }
                            return { ready: false, error: null };
                        }

                        // Check if website preview thumbnail is rendered and completed
                        const thumbs = Array.from(document.querySelectorAll('.lh-final-screenshot img, .lh-screenshot img, .lh-filmstrip img, img[alt*="screenshot" i], img[src*="data:image"], div[class*="screenshot"] img'));
                        const hasThumb = thumbs.length === 0 || thumbs.some(img => {
                            return img.complete && (img.naturalWidth > 0 || (img.src && img.src.startsWith('data:image')));
                        });

                        return { ready: visible.length >= 4 && hasThumb, error: null };
                    }''', tab_selector)
                    if eval_res and eval_res.get("error"):
                        err_snippet = eval_res["error"].replace("\n", " ").strip()
                        if rate_limited["hit"] or "too many requests" in err_snippet.lower() or "quota" in err_snippet.lower():
                            result["rateLimited"] = True
                        raise Exception(f"PageSpeed web error: {err_snippet}")
                    ready = bool(eval_res and eval_res.get("ready"))
                    if ready:
                        break
                return ready

            async def prepare_clean_report_view():
                # Wait for network and fonts to finish settling
                try:
                    await page.wait_for_load_state("networkidle", timeout=10000)
                except Exception:
                    pass

                try:
                    await page.evaluate("() => document.fonts ? document.fonts.ready : Promise.resolve()")
                except Exception:
                    pass

                # Dismiss Google cookie notice if present so it doesn't cover content
                try:
                    cookie_btn = await page.query_selector(
                        "a:has-text('Ok, Got it.'), button:has-text('Ok, Got it.'), [aria-label*='cookie' i] button"
                    )
                    if cookie_btn and await cookie_btn.is_visible():
                        await cookie_btn.click()
                        await asyncio.sleep(0.3)
                except Exception:
                    pass

                # Scroll through the report to trigger lazy-loaded sections/images, then return to top
                await page.evaluate('''async () => {
                    const step = 700;
                    const maxScroll = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
                    for (let y = 0; y <= maxScroll; y += step) {
                        window.scrollTo(0, y);
                        await new Promise(r => setTimeout(r, 120));
                    }
                    window.scrollTo({ top: 0, behavior: "instant" });

                    // Prevent fixed headers/overlays from overlapping content during full-page stitching
                    document.querySelectorAll('header, [role="banner"]').forEach(el => {
                        const style = window.getComputedStyle(el);
                        if (style.position === 'fixed') {
                            el.style.position = 'relative';
                        }
                    });
                }''')
                target_width = await page.evaluate('''() => {
                    const sw = Math.max(
                        document.documentElement.scrollWidth || 0,
                        document.body ? document.body.scrollWidth : 0
                    );
                    return Math.min(1920, Math.max(1440, sw));
                }''')
                await page.set_viewport_size({"width": target_width, "height": 900})
                await asyncio.sleep(0.8)

            # --- MOBILE AUDIT ---
            if want_mobile:
                m_ready = await wait_for_scores_and_thumbnail("#mobile_tab")
                if not m_ready:
                    raise Exception("Mobile audit failed: PageSpeed gauges and thumbnail never appeared")

                # Allow any remaining animations or thumbnail renders to settle
                await asyncio.sleep(2)
                await prepare_clean_report_view()

                analyzed_mobile_url = page.url
                if "pagespeed.web.dev/analysis" not in analyzed_mobile_url:
                    raise Exception(f"Mobile audit did not land on real PageSpeed report URL: {analyzed_mobile_url}")

                m_scores = await page.evaluate('''() => {
                    const gauges = Array.from(document.querySelectorAll(".lh-gauge__percentage"));
                    const visible = gauges.filter(g => {
                        const r = g.getBoundingClientRect();
                        return r.width > 0 && r.height > 0 && window.getComputedStyle(g).display !== 'none' && g.innerText.trim().length > 0;
                    });
                    return visible.slice(0, 4).map(g => parseInt(g.innerText.trim()) || 0);
                }''')
                while len(m_scores) < 4:
                    m_scores.append(0)

                m_tbt = 0
                try:
                    m_tbt_text = await page.evaluate('''() => {
                        const elements = Array.from(document.querySelectorAll('*'));
                        for (let el of elements) {
                            if (el.textContent && el.textContent.trim() === 'Total Blocking Time') {
                                const r = el.getBoundingClientRect();
                                if (r.width > 0 && r.height > 0) {
                                    const parent = el.closest('div') || el.parentElement;
                                    return parent ? parent.innerText : '';
                                }
                            }
                        }
                        return '';
                    }''')
                    m_match_ms = re.search(r'(\d+[\d,]*)\s*ms', m_tbt_text)
                    m_match_s = re.search(r'([\d.]+)\s*s', m_tbt_text)
                    if m_match_ms:
                        m_tbt = int(m_match_ms.group(1).replace(',', ''))
                    elif m_match_s:
                        m_tbt = round(float(m_match_s.group(1)) * 1000)
                except:
                    pass

                # Capture real pagespeed.web.dev full-page mobile screenshot (JPEG quality 85)
                m_bytes = await page.screenshot(type="jpeg", quality=85, full_page=True)
                if not m_bytes or len(m_bytes) < 10000:
                    raise Exception("Mobile full-page screenshot was empty or unexpectedly small")
                m_b64 = base64.b64encode(m_bytes).decode('utf-8')

                result["mobile"] = {
                    "performance": m_scores[0],
                    "accessibility": m_scores[1],
                    "bestPractices": m_scores[2],
                    "seo": m_scores[3],
                    "totalBlockingTime": m_tbt,
                    "reportUrl": analyzed_mobile_url,
                    "screenshotData": m_b64
                }

            # --- DESKTOP AUDIT ---
            if want_desktop:
                if want_mobile:
                    # Switch to Desktop tab from Mobile
                    desktop_tab = await page.query_selector("#desktop_tab, [role='tab']:has-text('Desktop'), button:has-text('Desktop')")
                    if desktop_tab:
                        await desktop_tab.click()

                    d_ready = await wait_for_scores_and_thumbnail("#desktop_tab")
                    if not d_ready:
                        # Fallback: navigate directly to desktop URL
                        curr_url = page.url.replace("form_factor=mobile", "form_factor=desktop")
                        if "form_factor=" not in curr_url:
                            curr_url += ("&" if "?" in curr_url else "?") + "form_factor=desktop"
                        await page.goto(curr_url, wait_until="commit", timeout=60000)
                        d_ready = await wait_for_scores_and_thumbnail("#desktop_tab")
                else:
                    d_ready = await wait_for_scores_and_thumbnail("#desktop_tab")

                if not d_ready:
                    raise Exception("Desktop audit failed: PageSpeed desktop gauges and thumbnail never appeared")

                await asyncio.sleep(2)
                await prepare_clean_report_view()

                analyzed_desktop_url = page.url
                if "pagespeed.web.dev/analysis" not in analyzed_desktop_url:
                    raise Exception(f"Desktop audit did not land on real PageSpeed report URL: {analyzed_desktop_url}")

                d_scores = await page.evaluate('''() => {
                    const gauges = Array.from(document.querySelectorAll(".lh-gauge__percentage"));
                    const visible = gauges.filter(g => {
                        const r = g.getBoundingClientRect();
                        return r.width > 0 && r.height > 0 && window.getComputedStyle(g).display !== 'none' && g.innerText.trim().length > 0;
                    });
                    return visible.slice(0, 4).map(g => parseInt(g.innerText.trim()) || 0);
                }''')
                while len(d_scores) < 4:
                    d_scores.append(0)

                d_tbt = 0
                try:
                    d_tbt_text = await page.evaluate('''() => {
                        const elements = Array.from(document.querySelectorAll('*'));
                        for (let el of elements) {
                            if (el.textContent && el.textContent.trim() === 'Total Blocking Time') {
                                const r = el.getBoundingClientRect();
                                if (r.width > 0 && r.height > 0) {
                                    const parent = el.closest('div') || el.parentElement;
                                    return parent ? parent.innerText : '';
                                }
                            }
                        }
                        return '';
                    }''')
                    d_match_ms = re.search(r'(\d+[\d,]*)\s*ms', d_tbt_text)
                    d_match_s = re.search(r'([\d.]+)\s*s', d_tbt_text)
                    if d_match_ms:
                        d_tbt = int(d_match_ms.group(1).replace(',', ''))
                    elif d_match_s:
                        d_tbt = round(float(d_match_s.group(1)) * 1000)
                except:
                    pass

                # Capture real pagespeed.web.dev full-page desktop screenshot (JPEG quality 85)
                d_bytes = await page.screenshot(type="jpeg", quality=85, full_page=True)
                if not d_bytes or len(d_bytes) < 10000:
                    raise Exception("Desktop full-page screenshot was empty or unexpectedly small")
                d_b64 = base64.b64encode(d_bytes).decode('utf-8')

                result["desktop"] = {
                    "performance": d_scores[0],
                    "accessibility": d_scores[1],
                    "bestPractices": d_scores[2],
                    "seo": d_scores[3],
                    "totalBlockingTime": d_tbt,
                    "reportUrl": analyzed_desktop_url,
                    "screenshotData": d_b64
                }

            # Derive page name from URL (last path segment in Title Case, or "Home page")
            cleaned_name = "Home page"
            try:
                parsed_path = target_url.split("//", 1)[-1].split("/", 1)[-1].strip("/")
                if parsed_path:
                    last_seg = parsed_path.split("/")[-1]
                    last_seg = re.sub(r"\.html?$", "", last_seg, flags=re.IGNORECASE)
                    cleaned_name = re.sub(r"[-_]+", " ", last_seg).strip().title() or "Home page"
            except Exception:
                pass

            base_report_url = strip_form_factor(
                result.get("desktop", {}).get("reportUrl")
                or result.get("mobile", {}).get("reportUrl")
                or f"https://pagespeed.web.dev/analysis?url={encoded}"
            )
            result["analysisBaseUrl"] = base_report_url
            result["reportUrl"] = base_report_url
            if "mobile" in result:
                result["mobile"]["reportUrl"] = with_form_factor(base_report_url, "mobile")
            if "desktop" in result:
                result["desktop"]["reportUrl"] = with_form_factor(base_report_url, "desktop")

            result["success"] = True
            result["pageName"] = cleaned_name
            result["elapsed"] = round(time.time() - start, 1)

        except Exception as ex:
            result["error"] = str(ex)
        finally:
            await browser.close()

    return result

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Target URL required"}))
        sys.exit(1)

    url_arg = sys.argv[1]
    out_file = sys.argv[2] if len(sys.argv) > 2 else "current_run_output.json"
    strat_arg = sys.argv[3] if len(sys.argv) > 3 else "both"
    tz_arg = sys.argv[4] if len(sys.argv) > 4 else "Asia/Kolkata"

    res = asyncio.run(audit(url_arg, strat_arg, tz_arg))
    with open(out_file, "w", encoding="utf-8") as f:
        json.dump(res, f)

    summary = {
        "success": res.get("success", False),
        "url": res.get("url"),
        "pageName": res.get("pageName"),
        "analysisBaseUrl": res.get("analysisBaseUrl"),
        "error": res.get("error"),
        "mobile": {k: v for k, v in res.get("mobile", {}).items() if k != "screenshotData"},
        "desktop": {k: v for k, v in res.get("desktop", {}).items() if k != "screenshotData"}
    }
    print("AUDIT_RESULT=" + json.dumps(summary))
