// Non-secret transport settings with the same shape as Codex Desktop injects.
const sitesHosts=['chatgpt.com','chatgpt-staging.com'];
const rows=sitesHosts.flatMap(host=>{
 const url=`https://${host}/backend-api/codex/sites/git/`;
 return [[`credential.${url}.helper`,''],
  [`credential.${url}.helper`,'unused-fixture-helper'],
  [`credential.${url}.useHttpPath`,'true'],
  [`http.${url}.proactiveAuth`,'none'],
  [`http.${url}.followRedirects`,'false']];
});
export const desktopSitesGit=Object.freeze(Object.fromEntries([
 ['GIT_CONFIG_COUNT',String(rows.length)],
 ...rows.flatMap(([key,value],i)=>[[`GIT_CONFIG_KEY_${i}`,key],[`GIT_CONFIG_VALUE_${i}`,value]]),
]));
