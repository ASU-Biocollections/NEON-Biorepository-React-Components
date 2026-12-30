import React, {
  useState,
  useEffect,
  useLayoutEffect,
} from 'react';

import GlobalStyles from '@mui/material/GlobalStyles';
import Typography from '@mui/material/Typography';

import NeonPage from '../lib_components/components/NeonPage/NeonPage';
import StyleSeeds from './StyleSeeds';
import BiorepoSearchSidebar from './BiorepoSearchSidebar';
import BiorepoSidebarContact from './BiorepoSidebarContact';
import { resolveBreadcrumbLinks } from './breadcrumbLinks';

export default function BiorepoPage() {
  const isSampleCatalog = window.location.pathname
    .endsWith('/collections/misc/browsecollprofiles.php');
  const isReadableSampleType = /\/sample-types\/[A-Za-z0-9][A-Za-z0-9._-]*\/?$/.test(window.location.pathname);
  const isCollectionProfile = isReadableSampleType || window.location.pathname.endsWith('/collections/misc/neoncollprofiles.php');
  const isRecordSearch = window.location.pathname.endsWith('/neon/search/index.php');
  const isRecordResults = window.location.pathname.endsWith('/collections/list.php');
  const isTaxonomyEditor = document.body.hasAttribute('data-neon-taxonomy-editor');
  const hasSearchSidebar = isRecordSearch || isRecordResults;
  const hasCustomSidebar = isSampleCatalog || isCollectionProfile || hasSearchSidebar || isTaxonomyEditor;
  const [config, setConfig] = useState(null);
  const [layoutReady, setLayoutReady] = useState(false);

  // Get breadcrumbs and sidebar from json based on pathname
  const [breadcrumbs, setBreadcrumbs] = useState([]);
  const [sidebarLinks, setSidebarLinks] = useState([]);
  const [sidebarTitle, setSidebarTitle] = useState('');

  useEffect(() => {
    // Fetch configuration from getSymbiniConfig.php
    const fetchConfig = async () => {
      try {
        const basePath = window.location.origin;
        let clientRootPath = window.NEON_CLIENT_ROOT;
        if (typeof clientRootPath !== 'string') {
          const pathSegments = window.location.pathname.split('/').slice(0, -1).filter(Boolean);
          clientRootPath = '';
          for (let i = 1; i <= pathSegments.length; i += 1) {
            const candidatePath = `/${pathSegments.slice(0, i).join('/')}`;
            const response = await fetch(
              `${basePath}${candidatePath}/neon-react/biorepo_lib/getSymbiniConfig.php`,
              { method: 'HEAD' },
            );
            if (response.ok) {
              clientRootPath = candidatePath;
              break;
            }
          }
        }
        const fetchUrl = `${basePath}${clientRootPath.endsWith('/') ? clientRootPath.slice(0, -1) : clientRootPath}/neon-react/biorepo_lib/getSymbiniConfig.php`;
        const response = await fetch(fetchUrl);
        if (!response.ok) {
          throw new Error('Failed to fetch configuration');
        }
        const data = await response.json();
        setConfig(data);
      } catch (error) {
        console.error('Error fetching configuration:', error);
        setLayoutReady(true);
      }
    };

    fetchConfig();
  }, []);

  useEffect(() => {
    if (!config) return;
    const fetchBreadcrumbs = async () => {
      try {
        const response = await fetch(`${config.CLIENT_ROOT}/neon-react/biorepo_lib/breadcrumbs.json?ts=${Date.now()}`);
        if (!response.ok) {
          throw new Error('Failed to fetch breadcrumbs');
        }
        const data = await response.json();
        const pathname = isReadableSampleType ? '/collections/misc/neoncollprofiles.php'
          : window.location.pathname.slice(config.CLIENT_ROOT.length);
        const breadcrumbData = data[pathname] || [{ name: 'Data & Samples', href: 'https://www.neonscience.org/data-samples' }, { name: 'Sample Portal' }];
        const resolved = resolveBreadcrumbLinks(breadcrumbData, window.location.search, document);
        const breadcrumbBase = new URL(`${config.CLIENT_ROOT}${pathname}`, window.location.origin);
        setBreadcrumbs(isReadableSampleType ? resolved.map((breadcrumb) => ({
          ...breadcrumb,
          href: breadcrumb.href ? new URL(breadcrumb.href, breadcrumbBase).href : undefined,
        })) : resolved);
      } catch (error) {
        console.error('Error fetching breadcrumbs:', error);
      }
    };

    const fetchSidebarLinks = async () => {
      try {
        const response = await fetch(`${config.CLIENT_ROOT}/neon-react/biorepo_lib/sidebar.json?ts=${Date.now()}`);
        if (!response.ok) {
          throw new Error('Failed to fetch sidebar links');
        }
        const data = await response.json();
        const { pathname } = window.location;
        const filename = isReadableSampleType ? 'neoncollprofiles.php' : pathname.split('/').pop();

        const sidebarData = data[filename] || data.default;
        setSidebarLinks(sidebarData.links);
        setSidebarTitle(sidebarData.sidebarTitle);
      } catch (error) {
        console.error('Error fetching sidebar links:', error);
      }
    };

    const layoutRequests = [fetchBreadcrumbs()];
    if (!isTaxonomyEditor) layoutRequests.push(fetchSidebarLinks());
    Promise.allSettled(layoutRequests)
      .then(() => setLayoutReady(true));
  }, [config, isReadableSampleType, isTaxonomyEditor]);
  
  useLayoutEffect(() => {
    if (!layoutReady) return;
    const neonPageContent = document.querySelector(
      'div[data-selenium="neon-page.content"]'
    );
  
    if (neonPageContent) {
  
      window.dispatchEvent(
        new CustomEvent('biorepo:neon-page-ready')
      );
    }
  }, [layoutReady]);
  const sidebarContact = <BiorepoSidebarContact divider />;
  const taxonomySidebar = (
    <aside data-taxonomy-sidebar aria-label="Samples & Specimens">
      <header className="taxonomy-sidebar-heading">
        <Typography variant="h5" component="h2" sx={{ fontWeight: 700 }}>
          Samples &amp; Specimens
        </Typography>
      </header>
      <div id="neon-taxonomy-unmapped-sidebar" />
    </aside>
  );

  return (
    <NeonPage
      breadcrumbs={breadcrumbs}
      breadcrumbHomeHref="https://www.neonscience.org/"
      sidebarLinks={hasCustomSidebar ? [] : sidebarLinks}
      sidebarFooter={isCollectionProfile || isTaxonomyEditor ? null : sidebarContact}
      sidebarContent={isTaxonomyEditor ? taxonomySidebar : hasSearchSidebar ? <BiorepoSearchSidebar /> : isSampleCatalog ? <div id="biorepo-catalog-filters" /> : isCollectionProfile ? <div id="biorepo-profile-navigation" /> : null}
      sidebarContentResponsive={isSampleCatalog || hasSearchSidebar}
      sidebarContentKeepMounted={hasSearchSidebar}
      sidebarDisableMaxHeight={isCollectionProfile}
      sidebarWidth={isSampleCatalog || hasSearchSidebar ? 340 : 300}
      sidebarTitle={isSampleCatalog ? 'Filter' : isRecordResults ? 'Search Results' : isRecordSearch ? 'Search' : isCollectionProfile ? '' : sidebarTitle}
      sidebarContainerClassName={isTaxonomyEditor ? 'taxonomy-editor-sidebar' : hasSearchSidebar ? 'search-sidebar' : isSampleCatalog ? 'catalog-sidebar' : isCollectionProfile ? 'profile-sidebar' : undefined}
    >
      <GlobalStyles styles={(theme) => ({
        '.search-sidebar .MuiTypography-h5': {
          fontSize: `${theme.typography.h5.fontSize} !important`,
          ...Object.fromEntries(
            Object.entries(theme.typography.h5)
              .filter(([key]) => key.startsWith('@media'))
              .map(([key, value]) => [key, { fontSize: `${value.fontSize} !important` }]),
          ),
        },
        '.search-sidebar .MuiCollapse-root, .search-sidebar .MuiCollapse-wrapper, .search-sidebar .MuiCollapse-wrapperInner': {
          width: '100%',
          minWidth: 0,
        },
        '.search-sidebar .MuiCollapse-wrapperInner': { paddingTop: '16px' },
        '.search-sidebar .MuiCollapse-wrapperInner > .MuiDivider-root': { display: 'none' },
      })} />
      {isTaxonomyEditor && (
        <GlobalStyles styles={(theme) => ({
          '#biorepo-page .MuiContainer-root:has(> [data-selenium="neon-page.content"] [data-taxonomy-assembly]), #biorepo-page [data-selenium="neon-page.content"]:has([data-taxonomy-assembly])': {
            paddingBlockEnd: 0,
          },
          '#biorepo-page .neon-taxonomy-editor-page:has([data-taxonomy-assembly])': {
            marginBlockEnd: 0,
          },
          '#biorepo-page .taxonomy-editor-sidebar': {
            padding: 0,
            minWidth: 0,
            [theme.breakpoints.down('md')]: {
              position: 'static',
              maxHeight: 'none',
              overflow: 'visible',
              boxShadow: 'none',
            },
          },
          '.taxonomy-sidebar-heading': {
            alignContent: 'center',
            boxSizing: 'border-box',
            display: 'grid',
            minBlockSize: 'var(--taxonomy-toolbar-offset, 0px)',
            position: 'relative',
            padding: theme.spacing(1, 5, 1, 4),
            '&::after': {
              content: '""',
              position: 'absolute',
              insetBlockEnd: 0,
              insetInline: theme.spacing(4, 2),
              borderBlockEnd: '1px solid #d6e0e7',
            },
            [theme.breakpoints.down('md')]: {
              minBlockSize: 0,
              paddingBlockStart: theme.spacing(2.5),
              paddingInline: theme.spacing(2),
              '&::after': { insetInline: theme.spacing(2) },
            },
          },
          '#neon-taxonomy-unmapped-sidebar': {
            paddingInline: theme.spacing(4),
            [theme.breakpoints.down('md')]: { paddingInline: theme.spacing(2) },
          },
        })} />
      )}
      {(isSampleCatalog || isCollectionProfile) && (
        <GlobalStyles styles={(theme) => ({
          '.catalog-sidebar > div > .MuiDivider-root': { display: 'none' },
          '.catalog-sidebar > .neon__sidebar-sticky': {
            marginRight: theme.spacing(-3),
            paddingRight: theme.spacing(3),
          },
          '.profile-sidebar': { paddingTop: '24px' },
          '.profile-sidebar + [data-selenium="neon-page.content"]': {
            paddingTop: '16px',
            '--profile-content-gutter': theme.spacing(8),
          },
          // The host must stick inside the full-height sidebar, not inside its own short wrapper.
          '.profile-sidebar > #biorepo-profile-navigation': {
            position: 'sticky',
            top: 'calc(var(--neon-header-offset, 0px) + 24px)',
            maxHeight: 'calc(100dvh - var(--neon-header-offset, 0px) - 48px)',
            overflowY: 'auto',
            overflowX: 'hidden',
            width: '100%',
            boxSizing: 'border-box',
          },
          '@media (max-width: 959.95px)': {
            '.profile-sidebar + [data-selenium="neon-page.content"]': {
              '--profile-content-gutter': theme.spacing(5),
            },
            '.profile-sidebar': {
              position: 'sticky',
              top: 'var(--neon-header-offset, 0px)',
              padding: '12px 16px',
              zIndex: 10,
            },
            '.profile-sidebar > #biorepo-profile-navigation': {
              position: 'static',
              maxHeight: 'none',
              overflowY: 'visible',
            },
          },
        })} />
      )}
      <StyleSeeds />
    </NeonPage>
  );
}
