import { Env, FilterRule, ParsedDivarAd } from '../types';
import { extractIntFromPersian, inferDealType, normalizePersianText, parseDescriptionNLP, parseExtendedAttributesNLP } from '../engine/scorer';
import { fetchWithTransientRetry } from '../utils/network';

const DIVAR_HEADERS = {
  'Content-Type': 'application/json',
  'Accept': 'application/json',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
  'Origin': 'https://divar.ir',
  'Referer': 'https://divar.ir/'
};

function normalizeDivarCategorySlug(slug?: string): string {
  if (!slug) return 'residential-sell';
  if (slug === 'buy-residential') return 'residential-sell';
  if (slug === 'residential-rent') return 'residential-rent';
  if (slug === 'buy-commercial-property') return 'commercial-sell';
  if (slug === 'commercial-rent') return 'commercial-rent';
  return slug;
}

export interface DivarSearchResponse {
  tokens: string[];
  nextCursorDate: string | null;
  searchUid: string | null;
}

export async function searchDivarPostList(
  rule: FilterRule,
  env: Env,
  pagination?: { lastPostDate: string; page: number; searchUid?: string },
  onRetry?: () => void
): Promise<DivarSearchResponse> {
  const T = Math.min(Math.max(rule.tolerance_pct || 0.15, 0.0), 0.25);
  let cityIds: string[] = ['823']; // Default to Aliabad Katul (823) or custom
  let districts: string[] = [];

  try {
    const parsed = JSON.parse(rule.city_ids_json || '["823"]');
    if (Array.isArray(parsed) && parsed.length > 0) cityIds = parsed;
  } catch {}
  try {
    districts = JSON.parse(rule.districts_json || '[]');
  } catch {}

  const categorySlug = normalizeDivarCategorySlug(rule.divar_category_slug);
  const formData: Record<string, any> = {
    category: { str: { value: categorySlug } },
    sort: { str: { value: 'sort_date' } }
  };

  // Exclude real estate agency ads at Divar query level if requested
  if (rule.exclude_agency !== 0) {
    formData.business_type = { repeated_string: { value: ['personal'] } };
  }

  if (districts.length > 0) {
    formData.districts = { repeated_string: { value: districts } };
  }

  // Expand numeric bounds by ±tolerance so Pass 2 can score tolerance matches
  if (rule.deal_type === 'BUY' && (rule.min_budget > 0 || rule.max_budget > 0)) {
    const minP = rule.min_budget > 0 ? String(Math.floor(rule.min_budget * (1 - T))) : undefined;
    const maxP = rule.max_budget > 0 ? String(Math.ceil(rule.max_budget * (1 + T))) : undefined;
    formData.price = { number_range: { ...(minP ? { minimum: minP } : {}), ...(maxP ? { maximum: maxP } : {}) } };
  } else if (rule.deal_type === 'RENT') {
    if (rule.min_budget > 0 || rule.max_budget > 0) {
      const maxC = rule.max_budget > 0 ? String(Math.ceil(rule.max_budget * (1 + T))) : undefined;
      formData.credit = { number_range: { ...(maxC ? { maximum: maxC } : {}) } };
    }
    if (rule.max_rent > 0) {
      const maxR = String(Math.ceil(rule.max_rent * (1 + T)));
      formData.rent = { number_range: { maximum: maxR } };
    }
  }

  if (rule.min_area > 0 || rule.max_area > 0) {
    const minS = rule.min_area > 0 ? String(Math.floor(rule.min_area * (1 - T))) : undefined;
    const maxS = rule.max_area > 0 ? String(Math.ceil(rule.max_area * (1 + T))) : undefined;
    formData.size = { number_range: { ...(minS ? { minimum: minS } : {}), ...(maxS ? { maximum: maxS } : {}) } };
  }

  const payload: Record<string, any> = {
    city_ids: cityIds,
    source_view: 'CATEGORY',
    disable_recommendation: true,
    form_data: { data: formData },
    search_data: {
      form_data: { data: formData }
    }
  };

  if (pagination && pagination.lastPostDate && !pagination.lastPostDate.startsWith('sp_') && pagination.page <= 50) {
    payload.pagination_data = {
      '@type': 'type.googleapis.com/post_list.PaginationData',
      last_post_date: pagination.lastPostDate,
      page: pagination.page,
      layer_page: pagination.page,
      search_uid: pagination.searchUid || ''
    };
  }

  const baseUrl = env.DIVAR_PROXY_URL || 'https://api.divar.ir';
  const res = await fetchWithTransientRetry(
    `${baseUrl}/v8/postlist/w/search`,
    {
      method: 'POST',
      headers: DIVAR_HEADERS,
      body: JSON.stringify(payload)
    },
    { onRetry }
  );

  if (!res.ok) {
    let errDetail = '';
    try {
      errDetail = (await res.text()).slice(0, 300);
    } catch {}
    throw new Error(`Divar search failed with HTTP ${res.status}${errDetail ? `: ${errDetail}` : ''}`);
  }

  const data: any = await res.json();
  const widgets: any[] = data?.list_widgets || [];
  const tokens: string[] = [];

  for (const w of widgets) {
    if (w?.widget_type === 'POST_ROW') {
      const token = w?.data?.action?.payload?.token || w?.data?.token;
      if (token && typeof token === 'string') {
        tokens.push(token);
      }
    }
  }

  const nextCursorDate = data?.pagination?.data?.last_post_date ?? null;
  const searchUid = data?.pagination?.data?.search_uid ?? null;

  return { tokens, nextCursorDate, searchUid };
}

function parseDivarPersianRelativeTime(text: string): number | null {
  if (!text) return null;
  const now = Math.floor(Date.now() / 1000);
  const norm = normalizePersianText(text);

  if (norm.includes('لحظاتی پیش') || norm.includes('دقایقی پیش') || norm.includes('چند ثانیه پیش')) {
    return now - 300;
  }
  if (norm.includes('یک ربع پیش')) {
    return now - 900;
  }
  if (norm.includes('نیم ساعت پیش')) {
    return now - 1800;
  }

  const hourMatch = norm.match(/(\d+)\s*ساعت\s*پیش/);
  if (hourMatch) {
    const hours = parseInt(hourMatch[1], 10);
    return now - hours * 3600;
  }

  if (norm.includes('پریروز')) {
    return now - 2 * 86400;
  }
  if (norm.includes('دیروز')) {
    return now - 86400;
  }

  const dayMatch = norm.match(/(\d+)\s*روز\s*پیش/);
  if (dayMatch) {
    const days = parseInt(dayMatch[1], 10);
    return now - days * 86400;
  }

  const weekMatch = norm.match(/(\d+)\s*هفته\s*پیش/);
  if (weekMatch) {
    const weeks = parseInt(weekMatch[1], 10);
    return now - weeks * 7 * 86400;
  }

  const monthMatch = norm.match(/(\d+)\s*ماه\s*پیش/);
  if (monthMatch) {
    const months = parseInt(monthMatch[1], 10);
    return now - months * 30 * 86400;
  }

  return null;
}

function convertDivarWebpToJpg(url: string): string {
  if (!url) return url;
  return url.replace('/webp_post/', '/post/').replace(/\.webp($|\?)/, '.jpg$1');
}

export async function fetchDivarPostDetail(
  token: string,
  dealType: 'BUY' | 'RENT',
  env: Env,
  onRetry?: () => void
): Promise<ParsedDivarAd | null> {
  const baseUrl = env.DIVAR_PROXY_URL || 'https://api.divar.ir';
  const res = await fetchWithTransientRetry(
    `${baseUrl}/v8/posts-v2/web/${token}`,
    {
      method: 'GET',
      headers: DIVAR_HEADERS
    },
    { onRetry }
  );

  if (!res.ok) return null;
  const raw: any = await res.json();

  const sections: any[] = raw?.sections || [];
  let title = raw?.share?.title || raw?.seo?.title || 'آگهی ملک';
  let description = raw?.share?.description || '';
  const cityPersian =
    raw?.web_info?.city_persian ||
    raw?.city?.name ||
    raw?.seo?.web_info?.city_persian ||
    raw?.seo?.post_seo_schema?.web_info?.city_persian ||
    'علی‌آباد کتول';
  const districtPersian =
    raw?.web_info?.district_persian ||
    raw?.seo?.web_info?.district_persian ||
    raw?.seo?.post_seo_schema?.web_info?.district_persian ||
    '';
  let totalPrice = 0;
  let pricePerM2 = 0;
  let credit = 0;
  let rent = 0;
  let isConvertible = false;
  let area = 0;
  let landArea: number | null = null;
  let deedStatus: string | null = null;
  let unitsPerFloor: string | null = null;
  let flooring: string | null = null;
  let buildingFacade: string | null = null;
  let evacuationStatus: string | null = null;
  let bedrooms: number | null = null;
  let buildYear: number | null = null;
  let floorNumber: number | null = null;
  let floorText = '';
  const imageUrls: string[] = [];
  let primaryPhotoUrl: string | null = null;
  let latitude: number | null = null;
  let longitude: number | null = null;

  const rawBusinessType = raw?.web_info?.business_type || raw?.web_info?.contact_type || '';
  const businessType: 'personal' | 'real_estate' =
    String(rawBusinessType).includes('business') || String(rawBusinessType).includes('real-estate')
      ? 'real_estate'
      : 'personal';

  let postTimestamp = Math.floor(Date.now() / 1000);
  const sortDateRaw = raw?.data?.action_log?.server_side_info?.info?.sort_date || raw?.web_info?.created_at;
  if (sortDateRaw) {
    const parsedTime = Date.parse(sortDateRaw);
    if (!isNaN(parsedTime)) {
      postTimestamp = Math.floor(parsedTime / 1000);
    }
  }

  const widgetSpecs: ParsedDivarAd['specs'] = {};

  for (const sec of sections) {
    const sName = String(sec?.section_name || '').toUpperCase();
    const isForbiddenSection = sName.includes('SIMILAR') || sName.includes('RELATED') || sName.includes('RECOMMEND') || sName.includes('AGENCY_POSTS') || sName.includes('BANNER');
    const isImageSection = (sName === 'IMAGE' || sName === 'MEDIA' || !sName) && !isForbiddenSection;

    const widgets: any[] = sec?.widgets || [];
    for (const w of widgets) {
      const wType = w?.widget_type;
      const wData = w?.data || {};

      // Parse relative time if available in widgets (e.g. SUBTITLE_ROW or subtitle / title)
      if (wData.title && typeof wData.title === 'string' && wData.title.includes('پیش')) {
        const parsed = parseDivarPersianRelativeTime(wData.title);
        if (parsed) postTimestamp = parsed;
      }
      if (wData.subtitle && typeof wData.subtitle === 'string' && wData.subtitle.includes('پیش')) {
        const parsed = parseDivarPersianRelativeTime(wData.subtitle);
        if (parsed) postTimestamp = parsed;
      }

      if (wType === 'LEGEND_TITLE_ROW' && wData.title) {
        title = wData.title;
      } else if (wType === 'DESCRIPTION_ROW' && wData.text) {
        description += '\n' + wData.text;
      } else if (isImageSection && (wType === 'IMAGE_CAROUSEL' || wType === 'IMAGE_SLIDER_ROW' || wType === 'IMAGE_ROW')) {
        const items = wData.items || [];
        for (const it of items) {
          const rawU = it?.image?.url || it?.image_url;
          if (rawU && typeof rawU === 'string') {
            const u = convertDivarWebpToJpg(rawU);
            if (!imageUrls.includes(u)) {
              imageUrls.push(u);
            }
          }
        }
        if (wData.image?.url) {
          const u = convertDivarWebpToJpg(wData.image.url);
          if (!imageUrls.includes(u)) imageUrls.push(u);
        }
        if (wData.image_url) {
          const u = convertDivarWebpToJpg(wData.image_url);
          if (!imageUrls.includes(u)) imageUrls.push(u);
        }
      } else if (wType === 'MAP_ROW') {
        latitude =
          wData?.location?.exact_data?.point?.latitude ||
          wData?.location?.fuzzy_data?.point?.latitude ||
          null;
        longitude =
          wData?.location?.exact_data?.point?.longitude ||
          wData?.location?.fuzzy_data?.point?.longitude ||
          null;
      } else if (wType === 'GROUP_INFO_ROW' || wType === 'GROUP_FEATURE_ROW') {
        const items: any[] = wData.items || [];
        for (const item of items) {
          const k = normalizePersianText(item.title);
          const v = normalizePersianText(item.value);
          if (k.includes('متراژ')) area = extractIntFromPersian(v);
          else if (k.includes('ساخت')) buildYear = extractIntFromPersian(v);
          else if (k.includes('اتاق')) bedrooms = v.includes('بدون') ? 0 : extractIntFromPersian(v);
          else if (k.includes('پارکینگ')) {
            widgetSpecs.parking = typeof item.available === 'boolean' ? item.available : (!v.includes('ندارد') && (v.includes('دارد') || v.length === 0));
          } else if (k.includes('آسانسور')) {
            widgetSpecs.elevator = typeof item.available === 'boolean' ? item.available : (!v.includes('ندارد') && (v.includes('دارد') || v.length === 0));
          } else if (k.includes('انباری')) {
            widgetSpecs.storage = typeof item.available === 'boolean' ? item.available : (!v.includes('ندارد') && (v.includes('دارد') || v.length === 0));
          } else if (k.includes('بالکن')) {
            widgetSpecs.balcony = typeof item.available === 'boolean' ? item.available : (!v.includes('ندارد') && (v.includes('دارد') || v.length === 0));
          }
        }
      } else if (wType === 'UNEXPANDABLE_ROW' || wType === 'EXPANDABLE_ROW') {
        const k = normalizePersianText(wData.title);
        const v = normalizePersianText(wData.value);

        if (k.includes('قیمت کل')) totalPrice = extractIntFromPersian(v);
        else if (k.includes('قیمت هر متر')) pricePerM2 = extractIntFromPersian(v);
        else if (k.includes('ودیعه')) credit = extractIntFromPersian(v);
        else if (k.includes('اجاره')) rent = v.includes('رایگان') || v.includes('کامل') ? 0 : extractIntFromPersian(v);
        else if (k.includes('تبدیل')) isConvertible = true;
        else if (k.includes('متراژ زمین') || k.includes('مساحت زمین')) landArea = extractIntFromPersian(v);
        else if (k.includes('متراژ') && !area) area = extractIntFromPersian(v);
        else if (k.includes('طبقه')) {
          floorText = v;
          floorNumber = v.includes('همکف') ? 0 : extractIntFromPersian(v);
        } else if (k.includes('واحد در طبقه') || k.includes('تعداد واحد')) {
          unitsPerFloor = v;
        } else if (k.includes('سند')) {
          deedStatus = v;
        } else if (k.includes('جنس کف') || k.includes('کفپوش')) {
          flooring = v;
        } else if (k.includes('نمای ساختمان') || k.includes('نوع نما')) {
          buildingFacade = v;
        } else if (k.includes('وضعیت سکونت') || k.includes('تخلیه')) {
          evacuationStatus = v;
        } else if (k.includes('جهت ساختمان') || k.includes('جهت ملک')) {
          if (v.includes('شمالی')) widgetSpecs.direction = 'NORTH';
          else if (v.includes('جنوبی')) widgetSpecs.direction = 'SOUTH';
          else if (v.includes('شرقی') || v.includes('غربی')) widgetSpecs.direction = 'EAST_WEST';
          else if (v.includes('دو کله') || v.includes('دو نبش')) widgetSpecs.direction = 'DUAL';
        } else if (k.includes('کابینت')) {
          if (v.includes('های گلاس') || v.includes('هایگلاس')) widgetSpecs.cabinet = 'HIGH_GLOSS';
          else if (v.includes('ممبران') || v.includes('چوب')) widgetSpecs.cabinet = 'MEMBRANE_WOOD';
          else if (v.includes('ام دی اف') || v.toLowerCase().includes('mdf')) widgetSpecs.cabinet = 'MDF';
          else if (v.includes('فلزی')) widgetSpecs.cabinet = 'METAL';
        } else if (k.includes('سرمایش')) {
          widgetSpecs.cooling = [];
          if (v.includes('داکت')) widgetSpecs.cooling.push('DUCT_SPLIT');
          if (v.includes('گازی') || v.includes('اسپلیت')) widgetSpecs.cooling.push('SPLIT_AC');
          if (v.includes('چیلر')) widgetSpecs.cooling.push('CHILLER');
          if (v.includes('آبی')) widgetSpecs.cooling.push('WATER_COOLER');
        } else if (k.includes('گرمایش')) {
          widgetSpecs.heating = [];
          if (v.includes('از کف')) widgetSpecs.heating.push('FLOOR_HEATING');
          if (v.includes('شوفاژ') || v.includes('پکیج')) widgetSpecs.heating.push('PACKAGE_RADIATOR');
          if (v.includes('فن کویل')) widgetSpecs.heating.push('FAN_COIL_DUCT');
          if (v.includes('موتورخانه')) widgetSpecs.heating.push('CENTRAL_ENGINE');
        }
      }
    }
  }

  if (totalPrice > 0 && area > 0 && pricePerM2 === 0) {
    pricePerM2 = Math.round(totalPrice / area);
  }

  const categorySlug =
    raw?.web_info?.category_slug ||
    raw?.web_info?.category_slug_persian ||
    raw?.seo?.web_info?.category_slug_persian ||
    raw?.seo?.bread_crumb?.[0]?.search_data?.form_data?.data?.category?.str?.value ||
    '';

  // Merge structured KEY_VALUE specs with Persian NLP fallback from description
  const nlpSpecs = parseDescriptionNLP(description);
  const extendedAttrs = parseExtendedAttributesNLP(description, title, categorySlug);
  const actualDealType = inferDealType(categorySlug, totalPrice, credit, rent, dealType);

  const mergedSpecs: ParsedDivarAd['specs'] = {
    parking: widgetSpecs.parking ?? nlpSpecs.parking,
    elevator: widgetSpecs.elevator ?? nlpSpecs.elevator,
    storage: widgetSpecs.storage ?? nlpSpecs.storage,
    balcony: widgetSpecs.balcony ?? nlpSpecs.balcony,
    skeleton: widgetSpecs.skeleton ?? nlpSpecs.skeleton,
    direction: widgetSpecs.direction ?? nlpSpecs.direction,
    cabinet: widgetSpecs.cabinet ?? nlpSpecs.cabinet,
    cooling: widgetSpecs.cooling && widgetSpecs.cooling.length > 0 ? widgetSpecs.cooling : nlpSpecs.cooling,
    heating: widgetSpecs.heating && widgetSpecs.heating.length > 0 ? widgetSpecs.heating : nlpSpecs.heating
  };

  return {
    token,
    title,
    description,
    cityPersian,
    districtPersian,
    dealType: actualDealType,
    totalPrice,
    pricePerM2,
    credit,
    rent,
    isConvertible,
    area,
    landArea,
    bedrooms,
    buildYear,
    floorNumber,
    floorText,
    unitsPerFloor: unitsPerFloor ?? extendedAttrs.unitsPerFloor ?? null,
    primaryPhotoUrl: imageUrls.length > 0 ? imageUrls[0] : null,
    imageUrls,
    latitude,
    longitude,
    postTimestamp,
    businessType,
    specs: mergedSpecs,
    ...extendedAttrs,
    ...(deedStatus ? { deedStatus } : {}),
    ...(flooring ? { flooring } : {}),
    ...(buildingFacade ? { buildingFacade } : {}),
    ...(evacuationStatus ? { evacuationStatus } : {}),
    ...(landArea ? { landArea } : {})
  };
}
