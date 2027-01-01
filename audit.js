
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const outputDir = path.join(__dirname, 'audit-results');
const profileDir = path.join(__dirname, 'browser-profile');

fs.mkdirSync(outputDir, { recursive: true });

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

function ask(message) {
    return new Promise(resolve => rl.question(message, resolve));
}

async function main() {
    const context = await chromium.launchPersistentContext(
        profileDir,
        {
            headless: false,
            viewport: { width: 1366, height: 600 },
            args: ['--start-maximized']
        }
    );

    try {
        const page = context.pages()[0] || await context.newPage();

        await page.goto(
            'https://medicore.bugbuild.com/login?as=staff',
            { waitUntil: 'domcontentloaded' }
        );

        console.log('\n====================================');
        console.log('       MEDICORE AUTO AUDIT');
        console.log('       المرحلة الأولى');
        console.log('====================================');
        console.log('\nسجل الدخول بحساب Demo.');
        console.log('بعد الدخول افتح لوحة التحكم.');

        const answer = await ask(
            '\nاضغط Enter لبدء اكتشاف القائمة الجانبية: '
        );

        if (answer.trim().toLowerCase() === 'exit') {
            return;
        }

        console.log('\nبدأ اكتشاف القوائم...');

        // البحث عن عناصر التنقل في الصفحة
        const sidebarInfo = await page.evaluate(() => {
            const visible = element => {
                const style = getComputedStyle(element);
                const rect = element.getBoundingClientRect();

                return style.display !== 'none' &&
                    style.visibility !== 'hidden' &&
                    rect.width > 0 &&
                    rect.height > 0;
            };

            const candidates = [
                ...document.querySelectorAll(
                    'aside, nav, [role="navigation"]'
                )
            ].filter(visible);

            // اختيار أكبر منطقة تنقل مرئية
            const root = candidates.sort((a, b) => {
                const ra = a.getBoundingClientRect();
                const rb = b.getBoundingClientRect();
                return (rb.width * rb.height) -
                    (ra.width * ra.height);
            })[0];

            if (!root) {
                return {
                    found: false,
                    message: 'لم يتم العثور على قائمة جانبية باستخدام عناصر التنقل القياسية.'
                };
            }

            return {
                found: true,
                tag: root.tagName,
                role: root.getAttribute('role'),
                id: root.id || null,
                className: String(root.className || '').slice(0, 300)
            };
        });

        if (!sidebarInfo.found) {
            console.log('\nتعذر تحديد القائمة الجانبية تلقائيًا.');
            console.log(sidebarInfo.message);
            console.log('لم يتم الضغط على أي عنصر.');
            return;
        }

        console.log('\nتم العثور على منطقة التنقل.');
        console.log(sidebarInfo);

        // فتح القوائم التي تعلن صراحة أنها مغلقة
        let totalExpanded = 0;

        for (let round = 1; round <= 10; round++) {
            const result = await page.evaluate(() => {
                const visible = element => {
                    const style = getComputedStyle(element);
                    const rect = element.getBoundingClientRect();

                    return style.display !== 'none' &&
                        style.visibility !== 'hidden' &&
                        rect.width > 0 &&
                        rect.height > 0;
                };

                const roots = [
                    ...document.querySelectorAll(
                        'aside, nav, [role="navigation"]'
                    )
                ].filter(visible);

                const root = roots.sort((a, b) => {
                    const ra = a.getBoundingClientRect();
                    const rb = b.getBoundingClientRect();
                    return (rb.width * rb.height) -
                        (ra.width * ra.height);
                })[0];

                if (!root) {
                    return { clicked: 0 };
                }

                const controls = [
                    ...root.querySelectorAll(
                        'button[aria-expanded="false"],' +
                        '[role="button"][aria-expanded="false"],' +
                        '[role="treeitem"][aria-expanded="false"]'
                    )
                ].filter(visible);

                let clicked = 0;

                for (const control of controls) {
                    // لا نضغط على عناصر التنقل أو الروابط
                    if (
                        control.tagName === 'A' ||
                        control.closest('a')
                    ) {
                        continue;
                    }

                    control.click();
                    clicked++;
                }

                return { clicked };
            });

            totalExpanded += result.clicked;

            if (result.clicked === 0) {
                break;
            }

            await page.waitForTimeout(500);
        }

        console.log(`\nعدد عناصر القوائم التي تم فتحها: ${totalExpanded}`);

        // جمع جميع روابط القائمة الجانبية بعد فتح القوائم
        const audit = await page.evaluate(() => {
            const visible = element => {
                const style = getComputedStyle(element);
                const rect = element.getBoundingClientRect();

                return style.display !== 'none' &&
                    style.visibility !== 'hidden' &&
                    rect.width > 0 &&
                    rect.height > 0;
            };

            const roots = [
                ...document.querySelectorAll(
                    'aside, nav, [role="navigation"]'
                )
            ].filter(visible);

            const root = roots.sort((a, b) => {
                const ra = a.getBoundingClientRect();
                const rb = b.getBoundingClientRect();
                return (rb.width * rb.height) -
                    (ra.width * ra.height);
            })[0];

            if (!root) {
                return {
                    url: location.href,
                    title: document.title,
                    links: [],
                    buttons: []
                };
            }

            const links = [
                ...root.querySelectorAll('a[href]')
            ].map((element, index) => {
                const text = (
                    element.innerText ||
                    element.getAttribute('aria-label') ||
                    element.getAttribute('title') ||
                    ''
                ).trim();

                return {
                    index: index + 1,
                    text,
                    href: element.href,
                    rawHref: element.getAttribute('href'),
                    visible: visible(element),
                    ariaCurrent: element.getAttribute('aria-current'),
                    parentText: (
                        element.parentElement?.innerText || ''
                    ).trim().slice(0, 300)
                };
            });

            const buttons = [
                ...root.querySelectorAll(
                    'button,[role="button"],[role="treeitem"]'
                )
            ].filter(visible).map((element, index) => ({
                index: index + 1,
                text: (
                    element.innerText ||
                    element.getAttribute('aria-label') ||
                    element.getAttribute('title') ||
                    ''
                ).trim(),
                ariaExpanded: element.getAttribute('aria-expanded'),
                ariaControls: element.getAttribute('aria-controls'),
                title: element.getAttribute('title')
            }));

            return {
                url: location.href,
                title: document.title,
                capturedAt: new Date().toISOString(),
                sidebar: {
                    tag: root.tagName,
                    id: root.id || null,
                    className: String(root.className || '').slice(0, 300)
                },
                links,
                buttons
            };
        });

        const outputFile = path.join(
            outputDir,
            'sidebar-discovery.json'
        );

        fs.writeFileSync(
            outputFile,
            JSON.stringify(audit, null, 2),
            'utf8'
        );

        await page.screenshot({
            path: path.join(outputDir, 'sidebar-discovery.png'),
            fullPage: true
        });

        console.log('\n====================================');
        console.log('اكتمل اكتشاف القائمة الجانبية');
        console.log('====================================');
        console.log(`الروابط المكتشفة: ${audit.links.length}`);
        console.log(`عناصر التحكم: ${audit.buttons.length}`);
        console.log(`القوائم التي حاولنا فتحها: ${totalExpanded}`);
        console.log(`\nملف JSON: ${outputFile}`);
        console.log('\nلم يتم فتح صفحات الروابط أو تنفيذ عمليات حفظ أو حذف.');

        await ask('\nاضغط Enter لإغلاق الأداة...');
    } finally {
        await context.close();
    }
}

main()
    .catch(error => {
        console.error('\nحدث خطأ:', error);
    })
    .finally(() => {
        rl.close();
    });
