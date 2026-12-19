import "server-only";

import { productPageContent } from "@/lib/content/site-content";
import {
  bookingNoticeFallback,
  contentSectionDefinitions,
  parseContentBlockValue,
  parseSiteSettingValue,
  siteSettingDefinitions,
  type ManagedContentSection,
} from "@/lib/site/marketing";
import {
  buildSiteCatalog,
  EDITABLE_SETTING_FIELDS,
  type CatalogField,
  type ProposedChange,
} from "@/lib/site-assistant/core";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json, TablesInsert } from "@/types/supabase.generated";

type Admin = ReturnType<typeof createAdminClient>;
type JsonRecord = Record<string, Json>;

const SETTING_KEYS = [...Object.keys(EDITABLE_SETTING_FIELDS), "booking.notice", "website.page-copy"];

function asRecord(value: Json | null | undefined): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function text(record: JsonRecord, key: string, fallback: string) {
  const value = record[key];
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

// Reads straight from the tables and throws on error, so a failed read never
// shows fallback copy as the "before" value.
async function loadRows(admin: Admin) {
  const pageKeys = Array.from(new Set(contentSectionDefinitions.map((definition) => definition.pageKey)));
  const [blocks, settings] = await Promise.all([
    admin.from("content_blocks").select("*").in("page_key", pageKeys),
    admin.from("site_settings").select("*").in("setting_key", SETTING_KEYS),
  ]);

  if (blocks.error || settings.error) {
    throw new Error("Unable to load site content.");
  }

  const settingRow = (key: string) => settings.data.find((row) => row.setting_key === key) ?? null;
  const sections = contentSectionDefinitions.map((definition) =>
    parseContentBlockValue(
      definition,
      blocks.data.find(
        (row) =>
          row.page_key === definition.pageKey &&
          row.section_key === definition.sectionKey &&
          row.block_key === definition.blockKey,
      ) ?? null,
    ),
  );

  return {
    noticeRaw: asRecord(settingRow("booking.notice")?.value_json),
    pageCopyRaw: asRecord(settingRow("website.page-copy")?.value_json),
    sections,
    settings: siteSettingDefinitions
      .filter((definition) => definition.key in EDITABLE_SETTING_FIELDS)
      .map((definition) => parseSiteSettingValue(definition, settingRow(definition.key))),
  };
}

type Rows = Awaited<ReturnType<typeof loadRows>>;

function pageCopyPages(raw: JsonRecord) {
  return asRecord(raw.pages ?? raw);
}

function buildCatalog(rows: Rows) {
  const pages = pageCopyPages(rows.pageCopyRaw);

  return buildSiteCatalog({
    bookingNotice: {
      enabled: rows.noticeRaw.enabled === true,
      message: text(rows.noticeRaw, "message", bookingNoticeFallback.message),
      title: text(rows.noticeRaw, "title", bookingNoticeFallback.title),
      tone: text(rows.noticeRaw, "tone", bookingNoticeFallback.tone),
    },
    productPages: Object.values(productPageContent).map((content) => {
      const override = asRecord(pages[content.slug]);
      return {
        availabilityNote: text(override, "availabilityNote", content.availabilityNote ?? ""),
        headline: text(override, "headline", content.title),
        intro: text(override, "intro", content.intro),
        name: content.shortTitle,
        slug: content.slug,
        startingPriceLabel: text(override, "startingPriceLabel", content.startingPriceLabel),
      };
    }),
    sections: rows.sections.map((section) => ({
      key: section.definition.key,
      pageKey: section.definition.pageKey,
      title: section.definition.title,
      value: section.value,
    })),
    settings: rows.settings.map((setting) => ({
      fields: setting.definition.fields,
      key: setting.definition.key,
      label: setting.definition.label,
      value: setting.value,
    })),
  });
}

export async function loadSiteCatalog(): Promise<CatalogField[]> {
  return buildCatalog(await loadRows(createAdminClient()));
}

function setSectionPath(section: ManagedContentSection, path: string[], value: string) {
  const next = structuredClone(section.value);
  const [head, a, b] = path;

  if (head === "eyebrow" || head === "heading" || head === "body") {
    next[head] = value;
  } else if (head === "settings" && a) {
    next.settings[a] = value;
  } else if (head === "items" && a && b && next.items[Number(a)]) {
    next.items[Number(a)][b] = value;
  } else {
    throw new Error("Unknown section field.");
  }

  section.value = next;
}

/**
 * Writes the given values ("after" to apply, "before" to undo). Re-reads the live
 * rows first and returns false if any field has changed since the proposal.
 */
export async function writeSiteChanges(changes: ProposedChange[], direction: "apply" | "undo") {
  const admin = createAdminClient();
  const rows = await loadRows(admin);
  const live = new Map(buildCatalog(rows).map((field) => [field.id, field.value]));

  if (changes.some((change) => live.get(change.fieldId) !== (direction === "apply" ? change.before : change.after))) {
    return false;
  }

  const touchedSections = new Set<ManagedContentSection>();
  const touchedSettings = new Set<(typeof rows.settings)[number]>();
  let noticeTouched = false;
  let pageCopyTouched = false;
  const notice = { ...rows.noticeRaw };
  const pages = { ...pageCopyPages(rows.pageCopyRaw) };

  for (const change of changes) {
    const value = direction === "apply" ? change.after : change.before;
    const [kind, key, ...rest] = change.fieldId.split("/");

    if (kind === "section") {
      const section = rows.sections.find((item) => item.definition.key === key);
      if (!section) throw new Error("Unknown section.");
      setSectionPath(section, rest, value);
      touchedSections.add(section);
    } else if (kind === "setting") {
      const setting = rows.settings.find((item) => item.definition.key === key);
      if (!setting || !rest[0]) throw new Error("Unknown setting.");
      setting.value = { ...setting.value, [rest[0]]: value };
      touchedSettings.add(setting);
    } else if (kind === "notice" && key) {
      notice[key] = key === "enabled" ? value === "on" : value;
      noticeTouched = true;
    } else if (kind === "page-copy" && key && rest[0]) {
      pages[key] = { ...asRecord(pages[key]), [rest[0]]: value };
      pageCopyTouched = true;
    } else {
      throw new Error("Unknown field.");
    }
  }

  // shortcut: sequential upserts, not one transaction; a mid-way failure is logged as "failed" for Brandon.
  for (const section of touchedSections) {
    const { definition, value } = section;
    const payload: TablesInsert<"content_blocks"> = {
      block_key: definition.blockKey,
      block_type: definition.blockType,
      body: value.body,
      display_order: section.displayOrder,
      eyebrow: value.eyebrow || null,
      heading: value.heading,
      is_active: section.isActive,
      items_json: value.items,
      label: definition.title,
      page_key: definition.pageKey,
      section_key: definition.sectionKey,
      settings_json: value.settings,
    };
    const { error } = await admin.from("content_blocks").upsert(payload, { onConflict: "page_key,section_key,block_key" });
    if (error) throw new Error("Unable to save a content section.");
  }

  for (const setting of touchedSettings) {
    const { definition } = setting;
    const { error } = await admin.from("site_settings").upsert(
      {
        category_key: definition.categoryKey,
        description: definition.description,
        is_public: definition.public,
        label: definition.label,
        setting_key: definition.key,
        value_json: setting.value,
      },
      { onConflict: "setting_key" },
    );
    if (error) throw new Error("Unable to save a site setting.");
  }

  if (noticeTouched) {
    const { error } = await admin.from("site_settings").upsert(
      {
        category_key: "booking",
        description: "Sitewide lead-time and availability banner managed from Website Studio.",
        is_public: false,
        label: "Booking notice",
        setting_key: "booking.notice",
        value_json: notice,
      },
      { onConflict: "setting_key" },
    );
    if (error) throw new Error("Unable to save the booking notice.");
  }

  if (pageCopyTouched) {
    const { error } = await admin.from("site_settings").upsert(
      {
        category_key: "marketing",
        description: "Per-page showcase copy, availability notice, and starting price overrides.",
        is_public: true,
        label: "Website showcase page copy",
        setting_key: "website.page-copy",
        value_json: { ...rows.pageCopyRaw, pages },
      },
      { onConflict: "setting_key" },
    );
    if (error) throw new Error("Unable to save product page copy.");
  }

  return true;
}
