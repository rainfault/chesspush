-- Data written by earlier releases must survive document edits and profile restores.
INSERT INTO repertoire_training_sessions(id,scope_key,mode,state_json,created_at_ms,updated_at_ms)
VALUES('legacy','white','srs','{"step":1}',100,125);
INSERT INTO repertoire_training_reviews(session_id,decision_id,answered_at_ms,kind,uci,grade)
VALUES('legacy','choice',120,'correct','e2e4',4);
INSERT INTO repertoire_training_srs(decision_id,side,position_key,solution_key,repetitions,
    interval_days,due_at_ms,last_review_at_ms,stability,difficulty,scheduler_version)
VALUES('choice','white','initial','e2e4',1,3,259200120,120,3.2,4.5,6);
INSERT INTO practice_items(source,mode,saved,due_ms,reviewed_ms,stability,difficulty)
VALUES('{"type":"game","game_id":"fixture","ply":0}','calculation',1,86400100,100,1.1,4.2);
INSERT INTO practice_attempts(id,source,mode,answered_ms,report)
SELECT 'attempt',source,mode,reviewed_ms,'{"grade":1}' FROM practice_items;
INSERT INTO practice_causes(source,cause) SELECT source,'calculation' FROM practice_items;
