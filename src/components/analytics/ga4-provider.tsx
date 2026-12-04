"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

import { flushAnalyticsEvents } from "@/lib/analytics/client";
import {
  type AnalyticsRuntimeState,
  getAnalyticsRuntimeState,
  getGoogleAnalyticsInitScript,
  trackAnalyticsPageViewForRuntime,
} from "@/lib/analytics/events";

type GoogleAnalyticsProviderProps = {
  measurementId?: string;
};

function isPreviewDebugBuild() {
  return (
    process.env.NEXT_PUBLIC_GA_DEBUG_MODE === "true" &&
    (process.env.NEXT_PUBLIC_DEPLOY_CONTEXT === "deploy-preview" ||
      process.env.NEXT_PUBLIC_DEPLOY_CONTEXT === "branch-deploy")
  );
}

function GoogleAnalyticsRuntime({ measurementId }: GoogleAnalyticsProviderProps) {
  const pathname = usePathname();
  const initialPathRef = useRef(pathname);
  const initialPageViewSentRef = useRef(false);
  const [host, setHost] = useState("");
  const [isReady, setIsReady] = useState(false);
  const normalizedMeasurementId = measurementId?.trim();
  const previewDebugMode = isPreviewDebugBuild();

  useEffect(() => {
    setHost(window.location.hostname);
    // The public layout unmounts when entering admin; recheck the current URL
    // then so a delayed tag cannot retain public events across that boundary.
    return () => {
      flushAnalyticsEvents();
    };
  }, []);

  const runtimeState: AnalyticsRuntimeState =
    host.length > 0
      ? getAnalyticsRuntimeState({
          hostname: host,
          measurementId: normalizedMeasurementId,
          nodeEnv: process.env.NODE_ENV,
          pathname,
          previewDebugMode,
        })
      : { enabled: false, reason: "preview_or_temporary_host" };

  useEffect(() => {
    if (
      !runtimeState.enabled ||
      !normalizedMeasurementId ||
      !isReady
    ) {
      return;
    }

    const currentRuntime = {
      hostname: window.location.hostname,
      measurementId: normalizedMeasurementId,
      nodeEnv: process.env.NODE_ENV,
      pathname: window.location.pathname,
      previewDebugMode,
    };
    if (!getAnalyticsRuntimeState(currentRuntime).enabled) {
      flushAnalyticsEvents();
      return;
    }

    if (!initialPageViewSentRef.current) {
      initialPageViewSentRef.current = trackAnalyticsPageViewForRuntime({
        ...currentRuntime,
        pathname: initialPathRef.current,
      });
    }
    flushAnalyticsEvents();
  }, [isReady, normalizedMeasurementId, pathname, previewDebugMode, runtimeState.enabled]);

  useEffect(() => {
    if (host && !runtimeState.enabled) {
      flushAnalyticsEvents();
    }
  }, [host, pathname, runtimeState.enabled]);

  if (!runtimeState.enabled || !normalizedMeasurementId) {
    return null;
  }

  return (
    <>
      <Script
        id="ga4-script"
        src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(
          normalizedMeasurementId,
        )}`}
        strategy="afterInteractive"
      />
      <Script id="ga4-init" strategy="afterInteractive" onReady={() => setIsReady(true)}>
        {getGoogleAnalyticsInitScript(normalizedMeasurementId, {
          debugMode: runtimeState.debugMode === true,
        })}
      </Script>
    </>
  );
}

export function GoogleAnalyticsProvider(props: GoogleAnalyticsProviderProps) {
  return (
    <Suspense fallback={null}>
      <GoogleAnalyticsRuntime {...props} />
    </Suspense>
  );
}
