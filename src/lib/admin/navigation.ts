export type AdminPrimaryNavKey = "board" | "calendar" | "website" | "studio";
export type AdminMoreNavGroup = "Catalog" | "Site" | "Operations" | "System";
export type AdminPageKey =
  | AdminPrimaryNavKey
  | "decisions"
  | "feedback"
  | "inquiries"
  | "orders"
  | "products"
  | "pricing"
  | "content"
  | "site-assistant"
  | "media"
  | "faqs"
  | "testimonials"
  | "customers"
  | "reports"
  | "public-site"
  | "notifications"
  | "users"
  | "settings";

export type AdminPrimaryNavItem = {
  href: string;
  key: AdminPrimaryNavKey;
  label: string;
};

export type AdminMoreNavItem = {
  group: AdminMoreNavGroup;
  href: string;
  key: Exclude<AdminPageKey, AdminPrimaryNavKey>;
  label: string;
};

export type AdminPageMeta = {
  activePrimaryKey: AdminPrimaryNavKey;
  key: AdminPageKey;
  title: string;
};

export const ADMIN_HOME_HREF = "/admin";

export const ADMIN_PRIMARY_NAV_ITEMS: AdminPrimaryNavItem[] = [
  { href: "/admin", key: "board", label: "Board" },
  { href: "/admin/calendar", key: "calendar", label: "Calendar" },
  { href: "/admin/website", key: "website", label: "Website" },
  { href: "/admin/studio", key: "studio", label: "Studio" },
];

export const ADMIN_MORE_NAV_ITEMS: AdminMoreNavItem[] = [
  { group: "Catalog", href: "/admin/products", key: "products", label: "Products" },
  { group: "Catalog", href: "/admin/pricing", key: "pricing", label: "Pricing" },
  { group: "Site", href: "/admin/content", key: "content", label: "Content" },
  { group: "Site", href: "/admin/media", key: "media", label: "Media" },
  { group: "Site", href: "/admin/faqs", key: "faqs", label: "FAQs" },
  { group: "Site", href: "/admin/testimonials", key: "testimonials", label: "Testimonials" },
  { group: "Site", href: "/", key: "public-site", label: "View public site" },
  { group: "Operations", href: "/admin/customers", key: "customers", label: "Customers" },
  { group: "Operations", href: "/admin/reports", key: "reports", label: "Reports" },
  {
    group: "Operations",
    href: "/admin/notifications",
    key: "notifications",
    label: "Notifications",
  },
  { group: "System", href: "/admin/users", key: "users", label: "Users" },
  { group: "System", href: "/admin/settings", key: "settings", label: "Settings" },
  { group: "System", href: "/admin/feedback", key: "feedback", label: "Feedback" },
];

const PRIMARY_TITLE_BY_KEY: Record<AdminPrimaryNavKey, string> = {
  board: "Board",
  calendar: "Calendar",
  website: "Website",
  studio: "Studio",
};

export const ADMIN_DECISIONS_HREF = "/admin/decisions";

const EXACT_ROUTE_META: Record<string, AdminPageMeta> = {
  [ADMIN_DECISIONS_HREF]: {
    activePrimaryKey: "board",
    key: "decisions",
    title: "Decisions",
  },
  "/admin/orders/new": {
    activePrimaryKey: "board",
    key: "orders",
    title: "Add manual order",
  },
};

const DETAIL_ROUTE_META: Array<{
  activePrimaryKey: AdminPrimaryNavKey;
  href: string;
  key: AdminPageKey;
  title: string;
}> = [
  {
    activePrimaryKey: "board",
    href: ADMIN_DECISIONS_HREF,
    key: "decisions",
    title: "Decision",
  },
  {
    activePrimaryKey: "board",
    href: "/admin/update-details",
    key: "orders",
    title: "Update details",
  },
  {
    activePrimaryKey: "board",
    href: "/admin/inquiries",
    key: "inquiries",
    title: "Inquiry detail",
  },
  {
    activePrimaryKey: "board",
    href: "/admin/orders",
    key: "orders",
    title: "Order detail",
  },
  {
    activePrimaryKey: "studio",
    href: "/admin/customers",
    key: "customers",
    title: "Customer detail",
  },
];

const LEGACY_SECTION_META: Array<{
  activePrimaryKey: AdminPrimaryNavKey;
  href: string;
  key: AdminPageKey;
  title: string;
}> = [
  { activePrimaryKey: "board", href: "/admin/inquiries", key: "inquiries", title: "Inquiries" },
  { activePrimaryKey: "board", href: "/admin/orders", key: "orders", title: "Orders" },
  { activePrimaryKey: "website", href: "/admin/media", key: "media", title: "Media" },
  { activePrimaryKey: "website", href: "/admin/content", key: "content", title: "Content" },
  {
    activePrimaryKey: "website",
    href: "/admin/site-assistant",
    key: "site-assistant",
    title: "Change my site",
  },
  { activePrimaryKey: "website", href: "/admin/products", key: "products", title: "Products" },
  { activePrimaryKey: "website", href: "/admin/pricing", key: "pricing", title: "Pricing" },
  { activePrimaryKey: "website", href: "/admin/faqs", key: "faqs", title: "FAQs" },
  {
    activePrimaryKey: "website",
    href: "/admin/testimonials",
    key: "testimonials",
    title: "Testimonials",
  },
  { activePrimaryKey: "studio", href: "/admin/customers", key: "customers", title: "Customers" },
  { activePrimaryKey: "studio", href: "/admin/reports", key: "reports", title: "Reports" },
  {
    activePrimaryKey: "studio",
    href: "/admin/notifications",
    key: "notifications",
    title: "Notifications",
  },
  { activePrimaryKey: "studio", href: "/admin/users", key: "users", title: "Users" },
  { activePrimaryKey: "studio", href: "/admin/settings", key: "settings", title: "Settings" },
  { activePrimaryKey: "studio", href: "/admin/feedback", key: "feedback", title: "Feedback" },
];

function normalizeAdminPathname(pathname: string) {
  if (!pathname || pathname === "/admin/") {
    return ADMIN_HOME_HREF;
  }

  return pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
}

export function isAdminHrefActive(pathname: string, href: string) {
  const normalized = normalizeAdminPathname(pathname);

  if (href === "/admin") {
    return normalized === "/admin";
  }

  return normalized === href || normalized.startsWith(`${href}/`);
}

export function getAdminMoreGroups() {
  return ADMIN_MORE_NAV_ITEMS.reduce<Array<{ group: AdminMoreNavGroup; items: AdminMoreNavItem[] }>>(
    (groups, item) => {
      const currentGroup = groups.find((group) => group.group === item.group);

      if (currentGroup) {
        currentGroup.items.push(item);
        return groups;
      }

      groups.push({
        group: item.group,
        items: [item],
      });
      return groups;
    },
    [],
  );
}

export function getAdminPageMeta(pathname: string): AdminPageMeta {
  const normalizedPathname = normalizeAdminPathname(pathname);
  const exactRoute = EXACT_ROUTE_META[normalizedPathname];

  if (exactRoute) {
    return exactRoute;
  }

  if (/^\/admin\/inquiries\/[^/]+\/quote$/.test(normalizedPathname)) {
    return {
      activePrimaryKey: "board",
      key: "inquiries",
      title: "Build quote",
    };
  }

  const detailRoute = DETAIL_ROUTE_META.find(
    (route) =>
      normalizedPathname !== route.href && isAdminHrefActive(normalizedPathname, route.href),
  );

  if (detailRoute) {
    return {
      activePrimaryKey: detailRoute.activePrimaryKey,
      key: detailRoute.key,
      title: detailRoute.title,
    };
  }

  const primaryRoute = ADMIN_PRIMARY_NAV_ITEMS.find((item) =>
    isAdminHrefActive(normalizedPathname, item.href),
  );

  if (primaryRoute) {
    return {
      activePrimaryKey: primaryRoute.key,
      key: primaryRoute.key,
      title: PRIMARY_TITLE_BY_KEY[primaryRoute.key],
    };
  }

  const legacyRoute = LEGACY_SECTION_META.find((route) =>
    isAdminHrefActive(normalizedPathname, route.href),
  );

  if (legacyRoute) {
    return {
      activePrimaryKey: legacyRoute.activePrimaryKey,
      key: legacyRoute.key,
      title: legacyRoute.title,
    };
  }

  return {
    activePrimaryKey: "board",
    key: "board",
    title: PRIMARY_TITLE_BY_KEY.board,
  };
}

const ADMIN_FEEDBACK_HREF = "/admin/feedback";

/** Link to the feedback page that remembers which admin page she came from. */
export function getFeedbackHref(pathname: string | null) {
  const from = pathname ? normalizeAdminPathname(pathname) : null;
  return from && from.startsWith("/admin") && !isAdminHrefActive(from, ADMIN_FEEDBACK_HREF)
    ? `${ADMIN_FEEDBACK_HREF}?from=${encodeURIComponent(from)}`
    : ADMIN_FEEDBACK_HREF;
}
