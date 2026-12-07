-- Originals are stored byte for byte. Keep old clients working by excluding
-- files over the previous 2 MiB limit from their legacy bulk RPCs.
alter table public.note_images drop constraint note_images_payload_check,
  add constraint note_images_payload_check check (octet_length(payload) between 1 and 16777216);

create or replace function public.list_note_images(p_note_id text)
returns table(id uuid, filename text, media_type text, scale integer, data text)
language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := public.note_images_check_note(p_note_id, false);
begin
  return query select i.id,i.filename,i.media_type,i.scale,replace(encode(i.payload,'base64'),chr(10),'')
  from public.note_images i where i.user_id=owner_id and i.note_id=p_note_id and octet_length(i.payload)<=2097152
  order by i.created_at,i.id;
end $$;

create or replace function public.list_inline_note_images(p_note_id text)
returns table(id uuid, filename text, media_type text, scale integer, data text, anchor_paragraph integer, anchor_context text)
language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := public.note_images_check_note(p_note_id, false);
begin
  return query select i.id,i.filename,i.media_type,i.scale,replace(encode(i.payload,'base64'),chr(10),''),i.anchor_paragraph,i.anchor_context
  from public.note_images i where i.user_id=owner_id and i.note_id=p_note_id and octet_length(i.payload)<=2097152
  order by i.created_at,i.id;
end $$;

create function public.list_note_image_files(p_note_id text)
returns table(id uuid, filename text, media_type text, scale integer)
language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := public.note_images_check_note(p_note_id, false);
begin
  return query select i.id,i.filename,i.media_type,i.scale from public.note_images i
  where i.user_id=owner_id and i.note_id=p_note_id order by i.created_at,i.id;
end $$;

create function public.read_note_image_file(p_note_id text,p_image_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := public.note_images_check_note(p_note_id, false); image_data text;
begin
  select replace(encode(i.payload,'base64'),chr(10),'') into image_data from public.note_images i
  where i.user_id=owner_id and i.note_id=p_note_id and i.id=p_image_id;
  if not found then raise exception 'Image is no longer available.'; end if;
  return image_data;
end $$;

create function public.add_original_note_image(p_note_id text,p_filename text,p_media_type text,p_data text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := public.note_images_check_note(p_note_id,true); b bytea; image_id uuid;
begin
  if p_data is null or char_length(p_data) not between 32 and 22369624 then
    raise exception 'Choose an original JPG or PNG up to 16 MiB.';
  end if;
  b := decode(p_data,'base64');
  if octet_length(b) not between 24 and 16777216 or not coalesce(
    (p_media_type='image/png' and substring(b from 1 for 16)=decode('89504e470d0a1a0a0000000d49484452','hex')) or
    (p_media_type='image/jpeg' and substring(b from 1 for 3)=decode('ffd8ff','hex') and substring(b from octet_length(b)-1 for 2)=decode('ffd9','hex')), false)
  then raise exception 'Choose a valid JPG or PNG up to 16 MiB.'; end if;
  if public.note_image_pixel_count(b,p_media_type) not between 1 and 100000000 then
    raise exception 'Choose an image with no more than 100 megapixels.';
  end if;
  if (select count(*) from public.note_images i where i.user_id=owner_id and i.note_id=p_note_id)>=4 then
    raise exception 'A note can hold up to four images.';
  end if;
  if (select count(*) from public.note_images i where i.user_id=owner_id)>=40 then
    raise exception 'Your account can hold up to 40 note images.';
  end if;
  insert into public.note_images(user_id,note_id,filename,media_type,payload)
    values(owner_id,p_note_id,left(coalesce(nullif(btrim(p_filename),''),'Image'),120),p_media_type,b)
    returning id into image_id;
  return image_id;
end $$;

revoke all on function public.list_note_image_files(text), public.read_note_image_file(text,uuid),
  public.add_original_note_image(text,text,text,text) from public,anon,authenticated;
grant execute on function public.list_note_image_files(text), public.read_note_image_file(text,uuid),
  public.add_original_note_image(text,text,text,text) to authenticated;
