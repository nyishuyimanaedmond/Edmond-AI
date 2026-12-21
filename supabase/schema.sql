create table conversations(id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users on delete cascade, title text not null, pinned boolean not null default false, created_at timestamptz default now());
create table messages(id uuid primary key default gen_random_uuid(), conversation_id uuid not null references conversations on delete cascade, role text not null check(role in('user','model')), content text not null default '', files jsonb not null default '[]', sources jsonb not null default '[]', created_at timestamptz default now());
alter table conversations enable row level security;
alter table messages enable row level security;
create policy own on conversations for all using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy own on messages for all using(exists(select 1 from conversations c where c.id=conversation_id and c.user_id=auth.uid()));
insert into storage.buckets(id,name,public,file_size_limit) values('files','files',false,10485760);
create policy own_files on storage.objects for all using(bucket_id='files' and (storage.foldername(name))[1]=auth.uid()::text) with check(bucket_id='files' and (storage.foldername(name))[1]=auth.uid()::text);
