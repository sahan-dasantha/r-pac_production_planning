% =====================================================================
% sevenk_rules.lp  -  7-K day planning, version 1
% Rules only. All facts (jobs, clicks, order types, materials, the
% horizon, the priority levels) are written by run_7k.py.
% =====================================================================

% ---------------------------------------------------------------------
% 1. Calendar: working days are numbered 1, 2, 3 ... horizon
%    (run_7k.py converts these numbers to real dates, skipping Sundays)
%    Day horizon+1 is the WAITING list: jobs not planned in these days.
% ---------------------------------------------------------------------
day(1..H) :- horizon(H).

% ---------------------------------------------------------------------
% 2. Choice: every job is printed on exactly one day (jobs are not split)
%    or waits (day horizon+1) for the next planning round.
% ---------------------------------------------------------------------
1 { assign(J,D) : day(D) ; assign(J,H+1) : horizon(H) } 1 :- job(J).

% A starting suggestion from run_7k.py (a simple planner-like plan).
% It only gives the solver a good place to start. It never forces anything.
#defined hint/2.
#heuristic assign(J,D) : hint(J,D). [10,true]

% ---------------------------------------------------------------------
% 3. HARD RULE: clicks planned on one day can never exceed the capacity
%    (80,000 = 40,000 shift A + 40,000 shift B)
% ---------------------------------------------------------------------
:- day(D), capacity(C),
   #sum { N,J : assign(J,D), clicks(J,N) } > C.

% ---------------------------------------------------------------------
% 4. Material (coated / uncoated) comes from the reference number
% ---------------------------------------------------------------------
material(J,M) :- job_ref(J,R), ref_material(R,M).
other(coated,uncoated).
other(uncoated,coated).

mat_in_day(D,M) :- assign(J,D), day(D), material(J,M).
nonempty(D)     :- assign(_,D), day(D).
both(D)         :- mat_in_day(D,coated), mat_in_day(D,uncoated).

% On a day with jobs, one material block is printed first.
1 { first_mat(D,M) : mat_in_day(D,M) } 1 :- nonempty(D).

% Which material is on the machine at the end of the day
end_mat(D,M)  :- first_mat(D,M), not both(D).
end_mat(D,M2) :- first_mat(D,M1), both(D), other(M1,M2).

% Machine state: today's start comes from the Machine_State sheet.
% An empty day leaves the machine as it was.
state(0,M) :- last_material(M).
state(D,M) :- end_mat(D,M).
state(D,M) :- day(D), not nonempty(D), state(D-1,M).

% A blanket change happens only when the machine goes from UNCOATED to COATED:
% (a) the day starts with coated, but the machine holds uncoated from before,
% (b) a day has both materials and uncoated is printed first (so coated follows).
% Going from coated to uncoated needs no change: the blanket can still be used.
switch_enter(D)  :- first_mat(D,coated), state(D-1,uncoated).
switch_inside(D) :- both(D), first_mat(D,uncoated).

% ---------------------------------------------------------------------
% 5. Clicks used and left empty on each day
% ---------------------------------------------------------------------
used(D,U)   :- day(D), U = #sum { N,J : assign(J,D), clicks(J,N) }.
unused(D,X) :- used(D,U), capacity(C), X = C - U.

% ---------------------------------------------------------------------
% 6. Same reference (artwork) on the same day
% ---------------------------------------------------------------------
ref_day(R,D) :- assign(J,D), day(D), job_ref(J,R).

% ---------------------------------------------------------------------
% 7. PREFERENCES. A bigger level number is more important.
%    The level numbers are set in run_7k.py (PRIORITY LEVELS).
% ---------------------------------------------------------------------

% (a) Urgency: each order type has its own level, so a more urgent
%     order type is placed as early as possible before the next type.
%     A job on the waiting list counts as the latest possible day.
#minimize { D@L,J : assign(J,D), order_type(J,T), urgency_level(T,L) }.

% (b) Fill the days: leave the empty clicks on the LAST days, so the
%     early days are as close to 80,000 as possible. (A job is only
%     put on the waiting list if the days are really full.)
#minimize { X*(H-D+1)@L,D : unused(D,X), horizon(H), fill_level(L) }.

% (c) Fewer blanket changes (coated <-> uncoated)
#minimize { 1@L,D,enter  : switch_enter(D),  switch_level(L) ;
            1@L,D,inside : switch_inside(D), switch_level(L) }.

% (d) Keep the same reference together on one day
#minimize { 1@L,R,D : ref_day(R,D), ref_level(L) }.

% ---------------------------------------------------------------------
% 8. What the solver shows
% ---------------------------------------------------------------------
#show assign/2.
#show first_mat/2.
#show switch_enter/1.
#show switch_inside/1.
#show used/2.
