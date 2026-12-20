/**
 * Projection package identity — compiler version plus catalog and pinned-host
 * manifest identities. Persisted surfaces carry this identity so readers can
 * distinguish legacy records, compatible records, and records written by a
 * newer incompatible package.
 */

import { canonicalJson, sha256Hex } from "@nexus/solscript";
import { CANONICAL_WIDGET_CATALOG } from "./compiler/widgetSelector.js";
import { PINNED_HOST_DEFINITIONS } from "./widget/hostDefinitions.js";

export const PROJECTION_PACKAGE_NAME = "@nexus/projection-core";
export const PROJECTION_PACKAGE_VERSION = "0.3.0";
export const PROJECTION_COMPILER_VERSION = PROJECTION_PACKAGE_VERSION;

export const CATALOG_MANIFEST_ID = "nexus.projection-core/catalog";
export const CATALOG_MANIFEST_VERSION = "1";
export const HOST_MANIFEST_ID = "nexus.projection-core/hosts";
export const HOST_MANIFEST_VERSION = "1";

export interface ManifestIdentity {
  id: string;
  version: string;
  digest: string;
}

export interface ProjectionPackageIdentity {
  packageName: string;
  packageVersion: string;
  compilerVersion: string;
  catalog: ManifestIdentity;
  hosts: ManifestIdentity;
}

export function catalogManifestIdentity(): ManifestIdentity {
  return {
    id: CATALOG_MANIFEST_ID,
    version: CATALOG_MANIFEST_VERSION,
    digest: `sha256:${sha256Hex(
      canonicalJson({
        id: CATALOG_MANIFEST_ID,
        version: CATALOG_MANIFEST_VERSION,
        entries: CANONICAL_WIDGET_CATALOG,
      }),
    )}`,
  };
}

export function hostManifestIdentity(): ManifestIdentity {
  return {
    id: HOST_MANIFEST_ID,
    version: HOST_MANIFEST_VERSION,
    digest: `sha256:${sha256Hex(
      canonicalJson({
        id: HOST_MANIFEST_ID,
        version: HOST_MANIFEST_VERSION,
        entries: PINNED_HOST_DEFINITIONS,
      }),
    )}`,
  };
}

/** A fresh, mutable copy suitable for JSON persistence. */
export function projectionCoreIdentity(): ProjectionPackageIdentity {
  return {
    packageName: PROJECTION_PACKAGE_NAME,
    packageVersion: PROJECTION_PACKAGE_VERSION,
    compilerVersion: PROJECTION_COMPILER_VERSION,
    catalog: catalogManifestIdentity(),
    hosts: hostManifestIdentity(),
  };
}

export const PROJECTION_CORE_IDENTITY: Readonly<ProjectionPackageIdentity> = Object.freeze({
  packageName: PROJECTION_PACKAGE_NAME,
  packageVersion: PROJECTION_PACKAGE_VERSION,
  compilerVersion: PROJECTION_COMPILER_VERSION,
  catalog: Object.freeze(catalogManifestIdentity()),
  hosts: Object.freeze(hostManifestIdentity()),
});
