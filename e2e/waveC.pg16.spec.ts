import {expect,test} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {createIsolatedPg16Pool,assertPg16AppRuntimeAndForceRls} from './fixtures/core15.pg16';
test.beforeAll(async()=>{const p=createIsolatedPg16Pool();try{await assertPg16AppRuntimeAndForceRls(p);}finally{await p.end();}});
for(const width of [375,1280])test('public static Wave C, five lazy locales, axe and no horizontal overflow '+width,async({page})=>{
 await page.setViewportSize({width,height:812});await page.goto('/wave-c/public');
 const link=page.locator('main a').first();await expect(link).toBeVisible();await page.goto(await link.getAttribute('href') as string);
 for(const locale of ['en','te','hi','ta','kn']){
  await expect(page.locator('main select')).toBeVisible(); await page.locator('main select').selectOption(locale);
  await expect(page.locator('main')).toHaveAttribute('lang',locale); await expect(page.locator('main h1')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const scan=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
  expect(scan.violations.map(v=>v.id)).toEqual([]);
 }
});
