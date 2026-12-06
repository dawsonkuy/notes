-- Images intentionally live outside note_workspaces.tabs. Older clients can
-- edit text without round-tripping (or inadvertently removing) new media.
create table public.note_images (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  note_id text not null check (char_length(note_id) between 1 and 120),
  filename text not null check (char_length(filename) between 1 and 120),
  media_type text not null check (media_type in ('image/jpeg','image/png')),
  scale integer not null default 75 check (scale between 25 and 100),
  payload bytea not null check (octet_length(payload) between 1 and 2097152),
  created_at timestamptz not null default now()
);
create index note_images_owner_note_idx on public.note_images (user_id, note_id, created_at);
alter table public.note_images enable row level security;
revoke all on public.note_images from public, anon, authenticated;

-- Locks the workspace against simultaneous sealing or permanent deletion.
create function public.note_images_check_note(p_note_id text, p_lock boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := auth.uid(); note_tabs jsonb;
begin
  if owner_id is null then raise exception 'Sign in to add note images.'; end if;
  if p_lock then
    select tabs into note_tabs from public.note_workspaces where user_id=owner_id for update;
  else
    select tabs into note_tabs from public.note_workspaces where user_id=owner_id;
  end if;
  if not exists (select from jsonb_array_elements(note_tabs) n where n->>'id'=p_note_id
      and not (n ? 'sealed') and coalesce(n->>'deletedAt','')='') then
    raise exception 'Images require a synced, unprotected note.';
  end if;
  return owner_id;
end $$;
revoke all on function public.note_images_check_note(text,boolean) from public, anon, authenticated;

create function public.list_note_images(p_note_id text)
returns table(id uuid, filename text, media_type text, scale integer, data text)
language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := public.note_images_check_note(p_note_id, false);
begin
  return query select i.id,i.filename,i.media_type,i.scale,replace(encode(i.payload,'base64'),chr(10),'')
      from public.note_images i where i.user_id=owner_id and i.note_id=p_note_id order by i.created_at,i.id;
end $$;

-- Read dimensions out of the encoded file before render, not from client claims.
create function public.note_image_pixel_count(b bytea, media text)
returns bigint language plpgsql immutable strict set search_path = '' as $$
declare pos int; code int; len int; w bigint; h bigint; bytes int := octet_length(b);
begin
  if media='image/png' and bytes>=33 then
    w := get_byte(b,16)::bigint*16777216 + get_byte(b,17)*65536 + get_byte(b,18)*256 + get_byte(b,19);
    h := get_byte(b,20)::bigint*16777216 + get_byte(b,21)*65536 + get_byte(b,22)*256 + get_byte(b,23);
  elsif media='image/jpeg' and bytes>=24 then
    pos := 2;
    while pos+3<bytes loop
      if get_byte(b,pos)<>255 then return 0; end if;
      while pos+1<bytes and get_byte(b,pos)=255 loop pos:=pos+1; end loop;
      if pos+2>=bytes then return 0; end if;
      code:=get_byte(b,pos);
      if code in (0,216,217,218) then return 0; end if;
      if code=1 or code between 208 and 215 then pos:=pos+1; continue; end if;
      len:=get_byte(b,pos+1)*256+get_byte(b,pos+2);
      if len<2 or pos+len>=bytes then return 0; end if;
      if code in (192,193,194,195,197,198,199,201,202,203,205,206,207) then
        if len<8 then return 0; end if;
        h:=get_byte(b,pos+4)*256+get_byte(b,pos+5);
        w:=get_byte(b,pos+6)*256+get_byte(b,pos+7);
        exit;
      end if;
      pos:=pos+1+len;
    end loop;
  end if;
  if w is null or h is null or w not between 1 and 16000000 or h not between 1 and 16000000 then return 0; end if;
  return w*h;
end $$;
revoke all on function public.note_image_pixel_count(bytea,text) from public, anon, authenticated;

create function public.add_note_image(p_note_id text, p_filename text, p_media_type text, p_data text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := public.note_images_check_note(p_note_id, true); b bytea; image_id uuid; 
begin
  if p_data is null or char_length(p_data)>2796204 or p_data !~ '^[A-Za-z0-9+/]+={0,2}$' then
    raise exception 'Use a JPG or PNG no larger than 2 MB.';
  end if;
  b := decode(p_data,'base64');
  if octet_length(b) not between 24 and 2097152 or not coalesce(
    (p_media_type='image/png' and substring(b from 1 for 16)=decode('89504e470d0a1a0a0000000d49484452','hex')) or
    (p_media_type='image/jpeg' and substring(b from 1 for 3)=decode('ffd8ff','hex') and right(encode(substring(b from octet_length(b)-1 for 2),'hex'),4)='ffd9'), false)
  then raise exception 'Use a valid JPG or PNG no larger than 2 MB.'; end if;
  if public.note_image_pixel_count(b,p_media_type) not between 1 and 16000000 then
    raise exception 'Choose an image with no more than 16 megapixels.';
  end if;
  if (select count(*) from public.note_images i where i.user_id=owner_id and i.note_id=p_note_id)>=4 then
    raise exception 'A note can hold up to four images.';
  end if;
  if (select count(*) from public.note_images i where i.user_id=owner_id)>=40 then
    raise exception 'Your account can hold up to 40 note images.';
  end if;
  insert into public.note_images (user_id,note_id,filename,media_type,payload)
    values (owner_id,p_note_id,left(coalesce(nullif(btrim(p_filename),''),'Image'),120),p_media_type,b)
    returning id into image_id;
  return image_id;
end $$;

create function public.set_note_image_scale(p_note_id text,p_image_id uuid,p_scale integer)
returns void language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := public.note_images_check_note(p_note_id, true);
begin
  if p_scale is null or p_scale not between 25 and 100 then raise exception 'Choose a scale from 25%% to 100%%.'; end if;
  update public.note_images set scale=p_scale where user_id=owner_id and note_id=p_note_id and id=p_image_id;
  if not found then raise exception 'Image is no longer available.'; end if;
end $$;

create function public.remove_note_image(p_note_id text,p_image_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := public.note_images_check_note(p_note_id, true);
begin
  delete from public.note_images where user_id=owner_id and note_id=p_note_id and id=p_image_id;
end $$;

-- This is server-side rather than depending on every installed client. A
-- move to Trash retains images; permanent note/account deletion removes them.
create function public.guard_note_images_workspace()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select from public.note_images i join jsonb_array_elements(new.tabs) n on n->>'id'=i.note_id
      where i.user_id=new.user_id and n ? 'sealed') then
    raise exception 'Remove this note’s images before adding password protection.';
  end if;
  delete from public.note_images i where i.user_id=new.user_id
    and exists (select from jsonb_array_elements(old.tabs) n where n->>'id'=i.note_id)
    and not exists (select from jsonb_array_elements(new.tabs) n where n->>'id'=i.note_id);
  return new;
end $$;
revoke all on function public.guard_note_images_workspace() from public, anon, authenticated;
create trigger guard_note_images_workspace before update of tabs on public.note_workspaces
  for each row when (old.tabs is distinct from new.tabs) execute function public.guard_note_images_workspace();

revoke all on function public.list_note_images(text),public.add_note_image(text,text,text,text),
  public.set_note_image_scale(text,uuid,integer),public.remove_note_image(text,uuid) from public, anon, authenticated;
grant execute on function public.list_note_images(text),public.add_note_image(text,text,text,text),
  public.set_note_image_scale(text,uuid,integer),public.remove_note_image(text,uuid) to authenticated;
