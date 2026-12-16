"""Render documentation screenshots from preview.html; never accesses a Codex profile."""
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
OUT = HERE / 'docs' / 'images'


def browser_executable():
    for path in (
        Path('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'),
        Path('C:/Program Files/Microsoft/Edge/Application/msedge.exe'),
        Path('C:/Program Files/Google/Chrome/Application/chrome.exe'),
    ):
        if path.is_file():
            return str(path)
    raise RuntimeError('Edge or Chrome is required to render the preview')


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True, executable_path=browser_executable())
    for locale in ('ru', 'en'):
        target = OUT / locale
        target.mkdir(parents=True, exist_ok=True)
        page = browser.new_page(viewport={'width': 1100, 'height': 720}, device_scale_factor=1, locale='ru-RU' if locale == 'ru' else 'en-US')
        page.goto((HERE / 'preview.html').as_uri() + '?lang=' + locale)
        page.locator('#ca-open').wait_for()
        full = target / 'where-is-icon.png'
        page.screenshot(path=str(full))
        page.locator('#ca-open').screenshot(path=str(target / 'account-icon.png'), scale='css')
        page.locator('#ca-open').click()
        page.locator('.ca[open] .row').first.wait_for()
        page.wait_for_timeout(250)
        page.screenshot(path=str(target / 'accounts-window.png'))
        page.close()

        with Image.open(full) as image:
            crop = image.crop((0, 490, 460, 720))
            draw = ImageDraw.Draw(crop)
            draw.ellipse((6, 96, 46, 136), outline='#9ed8bd', width=2)
            draw.line((49, 115, 93, 115), fill='#9ed8bd', width=2)
            font = ImageFont.truetype('C:/Windows/Fonts/segoeui.ttf', 13)
            draw.text((100, 104), 'Аккаунты' if locale == 'ru' else 'Accounts', fill='#d9e8df', font=font)
            crop.save(full)
        with Image.open(target / 'account-icon.png') as image:
            image.resize((160, 160), Image.Resampling.LANCZOS).save(target / 'account-icon.png')
    browser.close()
