
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const outputDir = path.join(__dirname, 'audit-results');
const profileDir = path.join(__dirname, 'browser-profile');

if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
}

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

function waitForEnter(message) {
    return new Promise(resolve => {
        rl.question(message, resolve);
    });
}

// تحويل اسم الصفحة إلى اسم صالح للملفات
function safeFileName(value) {
    return String(value || 'unknown-page')
        .normalize('NFC')
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 100) || 'unknown-page';
}

// منع استبدال الملفات القديمة
function getUniqueBaseName(number, name) {
    const prefix = String(number).padStart(3, '0');
    const base = `${prefix}-${safeFileName(name)}`;

    let finalName = base;
    let suffix = 2;

    while (
        fs.existsSync(path.join(outputDir, `${finalName}.json`)) ||
        fs.existsSync(path.join(outputDir, `${finalName}.png`))
    ) {
        finalName = `${base}-${suffix}`;
        suffix++;
    }

    return finalName;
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

        console.log('\nافتح الموقع وسجل الدخول بحساب Demo بنفسك.');
        console.log('بعد الدخول انتقل إلى الصفحة التي تريد فحصها.');
        console.log('يمكنك فتح النوافذ العائمة قبل التقاط الصفحة.');

        let count = 1;

        while (true) {
            const answer = await waitForEnter(
                '\nاضغط Enter لالتقاط الصفحة الحالية، أو اكتب exit للخروج: '
            );

            if (answer.trim().toLowerCase() === 'exit') {
                console.log('\nتم إنهاء الفحص.');
                break;
            }

            // استخراج بيانات الصفحة
            const data = await page.evaluate(() => {

                const visible = element => {
                    const style = getComputedStyle(element);
                    const rect = element.getBoundingClientRect();

                    return style.display !== 'none' &&
                        style.visibility !== 'hidden' &&
                        rect.width > 0 &&
                        rect.height > 0;
                };

                const describe = element => ({
                    tag: element.tagName,
                    type: element.type || null,
                    text: (element.innerText || element.value || '')
                        .trim().slice(0, 500),
                    name: element.getAttribute('name'),
                    id: element.id || null,
                    href: element.tagName === 'A'
                        ? element.href
                        : null,
                    placeholder: element.getAttribute('placeholder'),
                    ariaLabel: element.getAttribute('aria-label'),
                    ariaExpanded: element.getAttribute('aria-expanded'),
                    ariaControls: element.getAttribute('aria-controls'),
                    title: element.getAttribute('title'),
                    required: element.required || false,
                    disabled: element.disabled || false,
                    options: element.tagName === 'SELECT'
                        ? [...element.options].map(option => ({
                            text: option.text,
                            value: option.value
                        }))
                        : undefined
                });

                // عنوان الصفحة
                const pageHeading =
                    [...document.querySelectorAll('h1')]
                        .filter(visible)
                        .map(e => e.innerText.trim())
                        .find(Boolean);

                // اكتشاف النوافذ العائمة الظاهرة
                const dialogElements = [
                    ...document.querySelectorAll(
                        '[role="dialog"], dialog'
                    )
                ].filter(visible);

                const dialogs = dialogElements.map(element => {
                    const heading = [
                        ...element.querySelectorAll('h1,h2,h3,h4,h5,h6')
                    ]
                        .filter(visible)
                        .map(e => e.innerText.trim())
                        .find(Boolean);

                    return {
                        heading: heading || null,
                        ariaLabel: element.getAttribute('aria-label'),
                        text: element.innerText.trim().slice(0, 10000)
                    };
                });

                // اسم النافذة إن وجدت
                const modalName = dialogs.length
                    ? (
                        dialogs[0].heading ||
                        dialogs[0].ariaLabel ||
                        dialogs[0].text.split('\n')
                            .map(line => line.trim())
                            .find(Boolean)
                    )
                    : null;

                const pageName =
                    pageHeading ||
                    document.title ||
                    'unknown-page';

                return {
                    url: location.href,
                    title: document.title,

                    pageName,
                    modalName,

                    headings: [
                        ...document.querySelectorAll('h1,h2,h3,h4,h5,h6')
                    ]
                        .filter(visible)
                        .map(e => e.innerText.trim()),

                    buttons: [
                        ...document.querySelectorAll(
                            'button,[role="button"]'
                        )
                    ]
                        .filter(visible)
                        .map(describe),

                    links: [
                        ...document.querySelectorAll('a')
                    ]
                        .filter(visible)
                        .map(describe),

                    fields: [
                        ...document.querySelectorAll(
                            'input,select,textarea'
                        )
                    ]
                        .filter(visible)
                        .map(describe),

                    tables: [
                        ...document.querySelectorAll('table')
                    ]
                        .filter(visible)
                        .map(table => ({
                            headers: [
                                ...table.querySelectorAll('th')
                            ].map(e => e.innerText.trim()),

                            rows: [
                                ...table.querySelectorAll('tr')
                            ].map(row =>
                                [...row.querySelectorAll('td')]
                                    .map(cell => cell.innerText.trim())
                            )
                        })),

                    dialogs,

                    visibleText: document.body.innerText.slice(0, 30000)
                };
            });

            // تكوين اسم الملف من اسم الصفحة والنافذة
            let fileLabel = data.pageName;

            if (data.modalName) {
                fileLabel += '-' + data.modalName;
            }

            const number = String(count).padStart(3, '0');
            const fileBase = getUniqueBaseName(count, fileLabel);

            // حفظ JSON
            fs.writeFileSync(
                path.join(outputDir, `${fileBase}.json`),
                JSON.stringify(data, null, 2),
                'utf8'
            );

            // حفظ الصورة بنفس الاسم
            await page.screenshot({
                path: path.join(outputDir, `${fileBase}.png`),
                fullPage: true
            });

            console.log('\n------------------------------');
            console.log(`تم حفظ الفحص رقم: ${number}`);
            console.log(`اسم الصفحة: ${data.pageName}`);

            if (data.modalName) {
                console.log(`النافذة العائمة: ${data.modalName}`);
            }

            console.log(`اسم الملفات: ${fileBase}`);
            console.log(`الأزرار: ${data.buttons.length}`);
            console.log(`الروابط: ${data.links.length}`);
            console.log(`الحقول: ${data.fields.length}`);
            console.log(`الجداول: ${data.tables.length}`);
            console.log(`النوافذ العائمة: ${data.dialogs.length}`);
            console.log('------------------------------');

            count++;
        }

        await context.close();

    } catch (error) {
        console.error('\nحدث خطأ:', error);
        await context.close();
    }
}

main()
    .catch(error => {
        console.error('حدث خطأ:', error);
    })
    .finally(() => {
        rl.close();
    });
