import React, { useEffect, useState } from 'react';

import { makeStyles } from '../lib_components/components/Theme/makeStyles';
import { ThemeProvider } from '@mui/material/styles';

import Accordion from '@mui/material/Accordion';
import AccordionDetails from '@mui/material/AccordionDetails';
import AccordionSummary from '@mui/material/AccordionSummary';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
// #neon edit
import CircularProgress from '@mui/material/CircularProgress';
// #end neon edit
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import LinearProgress from '@mui/material/LinearProgress';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import Link from '@mui/material/Link';
import LinkIcon from '@mui/icons-material/Link';

import GetAppIcon from '@mui/icons-material/GetApp';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import InfoIcon from '@mui/icons-material/Info';
import SubdirectoryArrowRightIcon from '@mui/icons-material/SubdirectoryArrowRight';

import Theme from '../lib_components/components/Theme/Theme';

const useStyles = makeStyles()((theme) => ({
  card: {
    padding: theme.spacing(4),
    width: '100%',
    boxSizing: 'border-box',
    minWidth: 0,
    maxWidth: '100%',
    containerType: 'inline-size',
    containerName: 'sample-summary',
    [theme.breakpoints.down('sm')]: { padding: theme.spacing(2) },
  },

  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: theme.spacing(3),
    gap: theme.spacing(2),
  },

  titleRow: {
    display: 'flex',
    minWidth: 0,
    '& .MuiIconButton-root': { flexShrink: 0 },
    alignItems: 'center',
    gap: theme.spacing(1),
    marginBottom: theme.spacing(1),
  },

  title: {
    fontWeight: 700,
    minWidth: 0,
    overflowWrap: 'anywhere',
  },

  subtitle: {
    maxWidth: 900,
  },

  showAllButton: {
    border: 'none',
    background: 'none',
    cursor: 'pointer',
    color: theme.palette.primary.main,
    fontWeight: 600,
    whiteSpace: 'normal',
    maxWidth: '100%',
    fontSize: '1rem',
  },

  accordion: {
    '&.MuiAccordion-root': {
      border: 'none',
    },
  },

  accordionSummary: {
    paddingLeft: 0,
    paddingRight: 0,
    minHeight: 'unset',
    '&.Mui-expanded': {
      minHeight: 'unset',
    },
    '& .MuiAccordionSummary-content': {
      margin: theme.spacing(2, 0),
      minWidth: 0,
    },
    '& .MuiAccordionSummary-content.Mui-expanded': {
      margin: theme.spacing(2, 0),
      minWidth: 0,
    },
  },

  accordionDetails: {
    display: 'block',
    paddingTop: 0,
    paddingLeft: theme.spacing(5),
    paddingRight: 0,
    paddingBottom: theme.spacing(2),
    '@container sample-summary (max-width: 620px)': { paddingLeft: 0 },
  },

  familyRow: {
    width: '100%',
    minWidth: 0,
  },

  familyTopRow: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) auto',
    gap: theme.spacing(2),
    alignItems: 'center',
    marginBottom: theme.spacing(1),
    '@container sample-summary (max-width: 620px)': { gridTemplateColumns: 'minmax(0, 1fr)', gap: theme.spacing(0.5) },
  },

  familyLabel: {
    fontWeight: 700,
    minWidth: 0,
    overflowWrap: 'anywhere',
  },

  totalLabel: {
    whiteSpace: 'normal',
    overflowWrap: 'anywhere',
    fontWeight: 600,
  },

  progressRoot: {
    height: 8,
    borderRadius: 999,
    backgroundColor: theme.palette.grey[200],
  },

  subtypeLabel: {
    display: 'flex',
    minWidth: 0,
    '& > a, & > svg': { flexShrink: 0 },
    '& .MuiTypography-root': { minWidth: 0, overflowWrap: 'anywhere' },
    alignItems: 'center',
    gap: theme.spacing(1.5),
  },

  subtypeDot: {
    width: 6,
    height: 6,
    borderRadius: '50%',
    flexShrink: 0,
  },

  footer: {
    marginTop: theme.spacing(3),
    textAlign: 'center',
    color: theme.palette.text.secondary,
  },

  protocolRow: {
    display: 'flex',
    flexWrap: 'wrap',
    minWidth: 0,
    '& .MuiButton-root': { minWidth: 0, maxWidth: '100%', whiteSpace: 'normal' },
    '@container sample-summary (max-width: 620px)': {
      flexDirection: 'column', alignItems: 'stretch',
      '& .MuiButton-root': { width: '100%' },
    },
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: theme.spacing(1),
    marginBottom: theme.spacing(1.5),
    gap: theme.spacing(2),
  },

  protocolMeta: {
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    minWidth: 0,
    flexWrap: 'wrap',
  },

  protocolIcon: {
    flexShrink: 0,
    color: theme.palette.text.secondary,
    fontSize: 22,
  },

  protocolDivider: {
    width: 1,
    flexShrink: 0,
    height: 18,
    backgroundColor: theme.palette.grey[300],
  },

  protocolText: {
    minWidth: 0,
    overflowWrap: 'anywhere',
    flex: '1 1 0',
    color: theme.palette.text.secondary,
  },

  footerButton: {
    marginBottom: theme.spacing(1),
  },

  footerTotal: {
    marginTop: theme.spacing(1),
  },

  subtypeRow: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) auto',
    alignItems: 'center',
    minWidth: 0,
    gap: theme.spacing(1, 2),
    '@container sample-summary (max-width: 620px)': {
      gridTemplateColumns: 'minmax(0, 1fr)',
      '& > .MuiTypography-root': { textAlign: 'left' },
    },
    padding: theme.spacing(1, 2),
    borderRadius: 4,
    '&:hover': {
      backgroundColor: '#0073cf08',
    },
  },

  subtypeIconLink: {
    display: 'flex',
    alignItems: 'center',
    marginRight: theme.spacing(1),
    color: theme.palette.primary.main,
  },

  subtypeLinkIcon: {
    fontSize: 16,
  },

  subtypeNameLink: {
    color: 'inherit !important',
    textDecoration: 'none !important',

    '&:hover': {
      color: 'inherit !important',
      textDecoration: 'none !important',
    },

    '&:visited': {
      color: 'inherit !important',
    },

    '&:active': {
      color: 'inherit !important',
    },
  },

  subtypeCount: {
    minWidth: 0,
    textAlign: 'right',
    overflowWrap: 'anywhere',
  },
}));

// #neon edit
export default function CollectionTypeSummary() {
  const { classes } = useStyles();

  const [showAll, setShowAll] = useState(false);

  const [protocolMap, setProtocolMap] = useState({});

  const [summary, setSummary] = useState(() => (
    window.biorepoCollectionTypeSummary === null ? null : {
      families: window.biorepoCollectionTypeSummary || [],
      totalRecords: window.biorepoCollectionTypeSummaryTotal || 0,
    }
  ));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (summary || failed) return undefined;

    const { searchvar } = document.getElementById('biorepo-coll-type').dataset;
    const controller = new AbortController();
    const loadSummary = async () => {
      try {
        const response = await fetch(window.location.href, {
          method: 'POST',
          headers: { 'X-Biorepo-Summary': '1' },
          body: searchvar ? new URLSearchParams({ searchvar }) : undefined,
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('Summary request failed');
        const data = await response.json();
        if (!Array.isArray(data?.families) || !Number.isInteger(data.totalRecords)) {
          throw new Error('Invalid summary response');
        }
        setSummary(data);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    };

    loadSummary();
    return () => controller.abort();
  }, [summary, failed]);

  const sampleTypes = React.useMemo(
    () => (summary ? [...summary.families].sort((a, b) => b.total - a.total) : []),
    [summary],
  );

  useEffect(() => {
    if (!sampleTypes.length) return;

    const fetchProtocols = async () => {
      const response = await fetch(
        'https://data.neonscience.org/api/v0/documents',
      );

      const json = await response.json();

      const protocols = {};

      sampleTypes.forEach((family) => {
        const familyCode = family.family
          .split('–')[0]
          .trim();

        const match = json.data.find((doc) => {
          if (!doc.description) {
            return false;
          }

          if (family.family === 'TIS Soil Pit Sampling Protocol') {
            return doc.description === 'TIS Soil Pit Sampling Protocol';
          }

          return (
            doc.description.includes(
              'Protocol and Procedure',
            )
            && doc.description.includes(familyCode)
          );
        });

        if (match) {
          protocols[family.family] = {
            name: match.name,
            size: match.size,
            url: `https://data.neonscience.org/api/v0/documents/${match.name}`,
          };
        }

        if (family.family.includes('FSL')) {
          const fssMatch = json.data.find((doc) => {
            if (!doc.description) {
              return false;
            }

            return (
              doc.description.includes(
                'Protocol and Procedure',
              )
              && doc.description.includes('FSS')
            );
          });

          if (fssMatch) {
            protocols[`${family.family}_FSS`] = {
              name: fssMatch.name,
              size: fssMatch.size,
              url: `https://data.neonscience.org/api/v0/documents/${fssMatch.name}`,
            };
          }
        }

        if (family.family.includes('Neon Tower/Sensor Protocols')) {
          const wetDepMatch = json.data.find((doc) => {
            if (!doc.description) {
              return false;
            }

            return doc.description.includes(
              'NEON Sensor Command, Control, and Configuration (C3) Document: Wet Deposition',
            );
          });

          if (wetDepMatch) {
            protocols[`${family.family}_WETDEP`] = {
              name: wetDepMatch.name,
              size: wetDepMatch.size,
              url: `https://data.neonscience.org/api/v0/documents/${wetDepMatch.name}`,
            };
          }

          const particulateMatch = json.data.find((doc) => {
            if (!doc.description) {
              return false;
            }

            return doc.description.includes(
              'NEON Sensor Command, Control and Configuration (C3) Document: Particulate Analyzer - Mass',
            );
          });

          if (particulateMatch) {
            protocols[`${family.family}_PARTICULATE`] = {
              name: particulateMatch.name,
              size: particulateMatch.size,
              url: `https://data.neonscience.org/api/v0/documents/${particulateMatch.name}`,
            };
          }
        }
      });

      setProtocolMap(protocols);
    };

    fetchProtocols();
  }, [sampleTypes]);

  if (failed) {
    return (
      <div role="alert">
        Could not load the sample type summary. <button type="button" onClick={() => setFailed(false)}>Try again</button>
      </div>
    );
  }
  if (!summary) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: 16 }}>
        <CircularProgress size={32} aria-label="Loading sample type summary" />
      </div>
    );
  }

  const { totalRecords } = summary;
  const visibleTypes = showAll
    ? sampleTypes
    : sampleTypes.slice(0, 3);

  const formatNumber = (value) => (
    Number(value || 0).toLocaleString()
  );

  return (
    <ThemeProvider theme={Theme}>
      <div style={{ display: 'none' }}>
        <Button variant="outlined" color="primary">
          Style Seed
        </Button>
      </div>
      <Card className={classes.card}>
        <div className={classes.header}>
          <div>
            <div className={classes.titleRow}>
              <Typography
                variant="h5"
                component="h2"
                className={classes.title}
              >
                Sample Type Summary
              </Typography>

              <Tooltip
                title="Summary of records grouped by protocol and sample type."
                interactive
              >
                <IconButton size="small">
                  <InfoIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </div>

            <Typography
              variant="body1"
              className={classes.subtitle}
            >
              Records are grouped by protocol and sample type.
            </Typography>
          </div>
        </div>

        <Divider />

        {visibleTypes.map((family) => {
          const color = Theme.palette.primary.main;

          return (
            <Accordion
              key={family.family}
              className={classes.accordion}
              defaultExpanded={family === visibleTypes[0]}
            >
              <AccordionSummary
                expandIcon={<ExpandMoreIcon />}
                className={classes.accordionSummary}
              >
                <div className={classes.familyRow}>
                  <div className={classes.familyTopRow}>
                    <Typography
                      variant="subtitle1"
                      className={classes.familyLabel}
                    >
                      {family.family}
                    </Typography>

                    <Typography
                      variant="body1"
                      className={classes.totalLabel}
                    >
                      {`${formatNumber(family.total)} Samples (${family.percent}%)`}
                    </Typography>
                  </div>

                  {protocolMap[family.family] && (
                    <>
                      <div className={classes.protocolRow}>
                        <div className={classes.protocolMeta}>
                          <DescriptionOutlinedIcon
                            className={classes.protocolIcon}
                          />
                          <div className={classes.protocolDivider} />
                          <Typography
                            variant="body2"
                            className={classes.protocolText}
                          >
                            {protocolMap[family.family].name.replace(
                              '.pdf',
                              '',
                            )}
                          </Typography>
                        </div>
                        <Button
                          variant="outlined"
                          color="primary"
                          size="small"
                          startIcon={<GetAppIcon />}
                          href={protocolMap[family.family].url}
                          target="_blank"
                        >
                          Download Protocol
                        </Button>
                      </div>
                      {protocolMap[
                        `${family.family}_HBP`
                      ] && (
                        <div className={classes.protocolRow}>
                          <div className={classes.protocolMeta}>
                            <DescriptionOutlinedIcon
                              className={classes.protocolIcon}
                            />
                            <div className={classes.protocolDivider} />
                            <Typography
                              variant="body2"
                              className={classes.protocolText}
                            >
                              {protocolMap[
                                `${family.family}_HBP`
                              ].name.replace(
                                '.pdf',
                                '',
                              )}
                            </Typography>
                          </div>
                          <Button
                            variant="outlined"
                            color="primary"
                            size="small"
                            startIcon={<GetAppIcon />}
                            href={
                              protocolMap[
                                `${family.family}_HBP`
                              ].url
                            }
                            target="_blank"
                          >
                            Download Protocol
                          </Button>
                        </div>
                      )}
                      {protocolMap[
                        `${family.family}_FSS`
                      ] && (
                        <div className={classes.protocolRow}>
                          <div className={classes.protocolMeta}>
                            <DescriptionOutlinedIcon
                              className={classes.protocolIcon}
                            />
                            <div className={classes.protocolDivider} />
                            <Typography
                              variant="body2"
                              className={classes.protocolText}
                            >
                              {protocolMap[
                                `${family.family}_FSS`
                              ].name.replace(
                                '.pdf',
                                '',
                              )}
                            </Typography>
                          </div>
                          <Button
                            variant="outlined"
                            color="primary"
                            size="small"
                            startIcon={<GetAppIcon />}
                            href={
                              protocolMap[
                                `${family.family}_FSS`
                              ].url
                            }
                            target="_blank"
                          >
                            Download Protocol
                          </Button>
                        </div>
                      )}
                    </>
                  )}

                  {protocolMap[
                    `${family.family}_WETDEP`
                  ] && (
                    <div className={classes.protocolRow}>
                      <div className={classes.protocolMeta}>
                        <DescriptionOutlinedIcon
                          className={classes.protocolIcon}
                        />

                        <div className={classes.protocolDivider} />

                        <Typography
                          variant="body2"
                          className={classes.protocolText}
                        >
                          {protocolMap[
                            `${family.family}_WETDEP`
                          ].name.replace(
                            '.pdf',
                            '',
                          )}
                        </Typography>
                      </div>

                      <Button
                        variant="outlined"
                        color="primary"
                        size="small"
                        startIcon={<GetAppIcon />}
                        href={
                          protocolMap[
                            `${family.family}_WETDEP`
                          ].url
                        }
                        target="_blank"
                      >
                        Download Protocol
                      </Button>
                    </div>
                  )}

                  {protocolMap[
                    `${family.family}_PARTICULATE`
                  ] && (
                    <div className={classes.protocolRow}>
                      <div className={classes.protocolMeta}>
                        <DescriptionOutlinedIcon
                          className={classes.protocolIcon}
                        />

                        <div className={classes.protocolDivider} />

                        <Typography
                          variant="body2"
                          className={classes.protocolText}
                        >
                          {protocolMap[
                            `${family.family}_PARTICULATE`
                          ].name.replace(
                            '.pdf',
                            '',
                          )}
                        </Typography>
                      </div>

                      <Button
                        variant="outlined"
                        color="primary"
                        size="small"
                        startIcon={<GetAppIcon />}
                        href={
                          protocolMap[
                            `${family.family}_PARTICULATE`
                          ].url
                        }
                        target="_blank"
                      >
                        Download Protocol
                      </Button>
                    </div>
                  )}

                  <LinearProgress
                    variant="determinate"
                    value={family.percent}
                    classes={{
                      root: classes.progressRoot,
                    }}
                  />
                </div>
              </AccordionSummary>

              <AccordionDetails className={classes.accordionDetails}>
                {family.subtypes?.map((subtype) => {
                  const isIdentification = subtype.name.includes('Identifications');
                  const currentUrl = new URL(window.location.href);

                  currentUrl.searchParams.set('db', subtype.collid);
                  currentUrl.searchParams.set('page', '1');
                  currentUrl.searchParams.set('tabindex', '1');
                  currentUrl.searchParams.delete('imagepage');

                  return (
                    <div
                      key={subtype.name}
                      className={classes.subtypeRow}
                      style={{
                        paddingLeft: isIdentification ? 24 : 0,
                      }}
                    >
                      <div className={classes.subtypeLabel}>
                        {isIdentification ? (
                          <SubdirectoryArrowRightIcon
                            style={{
                              fontSize: 18,
                              opacity: 0.5,
                              marginRight: 2,
                            }}
                          />
                        ) : null}

                        <Link
                          href={`https://biorepo.neonscience.org/portal/collections/misc/neoncollprofiles.php?collid=${subtype.collid}`}
                          target="_blank"
                        >
                          <LinkIcon
                            className={classes.subtypeLinkIcon}
                          />
                        </Link>

                        <Typography
                          variant="body2"
                        >
                          <Link
                            className={classes.subtypeNameLink}
                            href={currentUrl.toString()}
                          >
                            {subtype.name}
                          </Link>
                        </Typography>
                      </div>

                      <Typography
                        variant="body2"
                        className={classes.subtypeCount}
                      >
                        {isIdentification
                          ? `${formatNumber(subtype.total)} Identifications`
                          : `${formatNumber(
                            subtype.total,
                          )} Samples (${subtype.percent}%)`}
                      </Typography>
                    </div>
                  );
                })}
              </AccordionDetails>

            </Accordion>
          );
        })}
        <Typography
          variant="body2"
          className={classes.footer}
          component="div"
        >
          {sampleTypes.length > 3 && (
            <div className={classes.footerButton}>
              <button
                type="button"
                className={`${classes.showAllButton} Mui`}
                onClick={() => setShowAll(!showAll)}
              >
                {showAll
                  ? 'Show fewer protocols'
                  : `Show all ${sampleTypes.length} protocols`}
              </button>
            </div>
          )}
          <div className={classes.footerTotal}>
            {`${formatNumber(totalRecords)} total samples`}
          </div>
        </Typography>
      </Card>
    </ThemeProvider>
  );
}
// #end neon edit

