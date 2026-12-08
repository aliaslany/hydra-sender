import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchSheypoorPostDetail,
  resolveSheypoorCitySlug,
  resolveSheypoorCitySlugs,
  searchSheypoorPostList
} from '../src/sheypoor/scraper';
import { Env, FilterRule } from '../src/types';

const mockEnv = {} as Env;
const mockRule = {
  city_ids_json: '["823"]',
  deal_type: 'BUY',
  min_budget: 0,
  max_budget: 6_000_000_000,
  tolerance_pct: 0.15
} as FilterRule;

describe('Sheypoor Scraper', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resolves city 823, supports multi-city lists, and avoids false Aliabad fallback on unmapped IDs', () => {
    expect(resolveSheypoorCitySlug(mockRule)).toBe('ali-abad-katul');
    expect(resolveSheypoorCitySlugs({ ...mockRule, city_ids_json: '["1", "24", "999"]' })).toEqual(['tehran', 'gorgan']);
    expect(resolveSheypoorCitySlugs({ ...mockRule, city_ids_json: '["999"]' })).toEqual([]);
    expect(resolveSheypoorCitySlugs({ ...mockRule, city_ids_json: '[]' })).toEqual(['ali-abad-katul']);
  });

  it('skips Sheypoor network request when rule specifies only unmapped city IDs', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const res = await searchSheypoorPostList({ ...mockRule, city_ids_json: '["999"]' }, mockEnv, { page: 1 });
    expect(res.tokens).toEqual([]);
    expect(res.nextCursorDate).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('infers RENT dealType from Sheypoor breadcrumbs even when caller asks for BUY', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: {
          attributes: {
            title: 'آپارتمان ۱۰۰ متری رهن',
            description: 'طبقه ۲ با آسانسور',
            breadcrumbs: [
              { title: 'گلستان' },
              { title: 'علی آباد کتول' },
              { title: 'املاک' },
              { title: 'رهن و اجاره آپارتمان' }
            ],
            location: 'گلستان، علی آباد کتول',
            price: [
              { label: 'رهن', amount: '400000000' },
              { label: 'اجاره', amount: '5000000' }
            ],
            attributes: [{ key: 'متراژ', value: '100' }],
            images: []
          }
        }
      })
    }));

    const ad = await fetchSheypoorPostDetail('sp_555000', 'BUY', mockEnv);
    expect(ad).not.toBeNull();
    expect(ad!.dealType).toBe('RENT');
    expect(ad!.propertyCategory).toBe('APARTMENT');
    expect(ad!.credit).toBe(400_000_000);
    expect(ad!.rent).toBe(5_000_000);
  });

  it('skips promoted paidEngagement, VIP, special, and banner blocks during search', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [
          { type: 'paidEngagement', id: '101', attributes: { title: 'Tehran Paid Ad' } },
          { type: 'special', items: [{ id: 111, attributes: { title: 'VIP Sari' } }] },
          { type: 'vip', items: [{ id: 222, attributes: { title: 'VIP Gorgan' } }] },
          { type: 'banner', id: 'ban1', attributes: {} },
          { type: 'normal', id: '333', attributes: { title: 'Normal Aliabad' } }
        ],
        meta: { normal_count: 1 }
      })
    }));

    const res = await searchSheypoorPostList(mockRule, mockEnv, { page: 1 });
    expect(res.tokens).toEqual(['sp_333']);
    expect(res.nextCursorDate).toBeNull();
  });

  it('filters search blocks by named districts and skips whole-city Sheypoor when only numeric Divar district IDs exist', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [
          { type: 'normal', id: '444', attributes: { title: 'آگهی فرهنگ', location: 'گلستان، علی آباد کتول، خیابان فرهنگ' } },
          { type: 'normal', id: '555', attributes: { title: 'آگهی جنگل', location: 'گلستان، علی آباد کتول، جاده جنگل' } }
        ],
        meta: { normal_count: 2 }
      })
    });
    vi.stubGlobal('fetch', fetchSpy);

    const namedDistRes = await searchSheypoorPostList({ ...mockRule, districts_json: '["فرهنگ"]' }, mockEnv, { page: 1 });
    expect(namedDistRes.tokens).toEqual(['sp_444']);

    fetchSpy.mockClear();
    const numericDistRes = await searchSheypoorPostList({ ...mockRule, districts_json: '["841"]' }, mockEnv, { page: 1 });
    expect(numericDistRes.tokens).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('extracts multi-word city/district, ندارد as false, سن بنا age, and breadcrumb property type', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: {
          attributes: {
            title: 'خانه ویلایی',
            description: 'تعداد واحد در طبقه: 2',
            breadcrumbs: [
              { title: 'گلستان' },
              { title: 'علی آباد کتول' },
              { title: 'املاک' },
              { title: 'خرید و فروش ویلا' }
            ],
            location: 'گلستان، علی آباد کتول، خیابان فرهنگ',
            addedAt: '2026-11-24 20:52:39.5360',
            price: [{ label: 'قیمت کل', amount: '4500000000' }],
            attributes: [
              { key: 'متراژ', value: '120' },
              { key: 'تعداد اتاق', value: '2' },
              { key: 'پارکینگ', value: 'دارد' },
              { key: 'انباری', value: 'ندارد' },
              { key: 'سن بنا', value: '۲ سال' }
            ],
            images: [{ source: { desktop: 'https://cdn.sheypoor.com/a.webp' } }]
          }
        }
      })
    }));

    const ad = await fetchSheypoorPostDetail('sp_469549140', 'BUY', mockEnv);
    expect(ad).not.toBeNull();
    expect(ad!.cityPersian).toBe('علی‌آباد کتول');
    expect(ad!.districtPersian).toBe('خیابان فرهنگ');
    expect(ad!.propertyTypeFa).toBe('ویلایی');
    expect(ad!.totalPrice).toBe(4_500_000_000);
    expect(ad!.area).toBe(120);
    expect(ad!.buildYear).toBe(1402);
    expect(ad!.specs.parking).toBe(true);
    expect(ad!.specs.storage).toBe(false);
    expect(ad!.unitsPerFloor).toBe('۲ واحدی');
    expect(ad!.postTimestamp).toBe(Math.floor(Date.parse('2026-11-24T20:52:39.5360+03:30') / 1000));
  });

  it('pre-filters obvious rent/commercial/agency blocks and retries once on transient HTTP 502', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: [
            { type: 'normal', id: '701', attributes: { title: 'رهن و اجاره آپارتمان ۱۱۰ متری' } },
            { type: 'normal', id: '702', attributes: { title: 'فروش مغازه تجاری بر اصلی' } },
            { type: 'normal', id: '703', attributes: { title: 'آپارتمان ۱۱۰ متری', isShopProfile: true } },
            { type: 'normal', id: '704', attributes: { title: 'واحد شخصی خوش نقشه', price: 4_800_000_000 } }
          ],
          meta: { normal_count: 4 }
        })
      });
    vi.stubGlobal('fetch', fetchMock);

    let retries = 0;
    const res = await searchSheypoorPostList(
      { ...mockRule, exclude_agency: 1, property_type: 'ALL_RESIDENTIAL' },
      mockEnv,
      { page: 1 },
      () => { retries++; }
    );
    expect(retries).toBe(1);
    expect(res.tokens).toEqual(['sp_704']);
  });
});
