-- Promote one existing account to instructor. Run in the Supabase SQL editor (or psql)
-- as the project owner after that person has signed up. Clients can never set roles.
-- Replace the email, run, and check that one row was updated.
update public.profiles
set role = 'instructor'
where id = (select id from auth.users where lower(email) = lower('instructor@example.edu'));

-- Undo: set role = 'student' with the same where clause.
-- Check: select p.role, u.email from public.profiles p join auth.users u on u.id = p.id where p.role <> 'student';
