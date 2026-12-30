-- One approved build and persona per investigation. An unseen planned
-- viewport remains outstanding even if the agent visited a different one.
WITH plan AS (SELECT id,scope FROM investigations WHERE id=?),
seen AS (
  SELECT o.seq,o.route,o.viewport,o.language,
         coalesce(json_extract(o.detail,'$.pageState'),'legacy') AS state
  FROM observations o JOIN plan ON o.id=plan.id
),
areas AS (
  SELECT route,viewport,language,state,min(seq) AS firstSeq,max(seq) AS lastSeq
  FROM seen GROUP BY route,viewport,language,state
  UNION ALL
  SELECT paths.value,screen.value,'','unvisited',NULL,NULL
  FROM plan,json_each(scope,'$.paths') paths,
    json_each(coalesce(json_extract(scope,'$.screens'),json_array(json_extract(scope,'$.viewport')))) screen
  WHERE NOT EXISTS (SELECT 1 FROM seen WHERE route=paths.value AND viewport=screen.value)
),
reviews AS (
  SELECT s.route,s.viewport,s.language,s.state,replace(d.stage,'playwright:','') stage,d.outcome,
         row_number() OVER (
           PARTITION BY s.route,s.viewport,s.language,s.state,replace(d.stage,'playwright:','')
           -- A different passing interaction never resolves a reported problem.
           ORDER BY CASE d.outcome WHEN 'candidate' THEN 0 WHEN 'independent' THEN 1 WHEN 'blocked' THEN 2 WHEN 'clear' THEN 3 WHEN 'partial' THEN 4 ELSE 5 END,d.seq DESC
         ) AS position
  FROM inspections d JOIN plan ON d.id=plan.id JOIN seen s ON s.seq=d.seq
)
SELECT route,viewport,language,firstSeq,lastSeq,stage,outcome FROM (
SELECT a.route,a.viewport,a.language,a.firstSeq,a.lastSeq,
       stages.value AS stage,coalesce(r.outcome,'unreviewed') AS outcome
FROM areas a CROSS JOIN plan JOIN json_each(plan.scope,'$.reviews') stages
LEFT JOIN reviews r ON r.route=a.route AND r.viewport=a.viewport
  AND r.language=a.language AND r.state=a.state AND r.stage=stages.value AND r.position=1
WHERE stages.value!='journey' OR NOT EXISTS (
 SELECT 1 FROM json_each(plan.scope,'$.journeys') j
 WHERE json_extract(j.value,'$.from')=a.route AND json_extract(j.value,'$.viewport')=a.viewport)
UNION ALL
SELECT json_extract(j.value,'$.from'),json_extract(j.value,'$.viewport'),'',
 (SELECT min(seq) FROM seen WHERE route=json_extract(j.value,'$.from') AND viewport=json_extract(j.value,'$.viewport')),
 (SELECT max(seq) FROM seen WHERE route=json_extract(j.value,'$.from') AND viewport=json_extract(j.value,'$.viewport')),'journey · '||json_extract(j.value,'$.name'),
 coalesce((SELECT outcome FROM reviews WHERE stage='journey · '||json_extract(j.value,'$.name')
 ORDER BY CASE outcome WHEN 'candidate' THEN 0 WHEN 'independent' THEN 1 WHEN 'clear' THEN 2 WHEN 'blocked' THEN 3 WHEN 'partial' THEN 4 ELSE 5 END LIMIT 1),'unreviewed')
FROM plan,json_each(plan.scope,'$.journeys') j
) ORDER BY firstSeq IS NULL,firstSeq,route,viewport,stage
