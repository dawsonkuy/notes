-- Keep the original bytes and preserve native paragraph placement. Web and
-- older mobile callers keep their existing functions and return signatures.
create function public.list_inline_note_image_files(p_note_id text)
returns table(id uuid, filename text, media_type text, scale integer,
  anchor_paragraph integer, anchor_context text)
language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := public.note_images_check_note(p_note_id, false);
begin
  return query select i.id, i.filename, i.media_type, i.scale, i.anchor_paragraph, i.anchor_context
    from public.note_images i
    where i.user_id = owner_id and i.note_id = p_note_id
    order by i.created_at, i.id;
end $$;

create function public.add_original_inline_note_image(p_note_id text, p_filename text, p_media_type text,
  p_data text, p_anchor_paragraph integer, p_anchor_context text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare image_id uuid;
begin
  if p_anchor_paragraph is null or p_anchor_paragraph not between 0 and 300000
     or p_anchor_context is null or char_length(p_anchor_context) > 160 then
    raise exception 'Invalid note image placement.';
  end if;
  image_id := public.add_original_note_image(p_note_id, p_filename, p_media_type, p_data);
  update public.note_images set anchor_paragraph = p_anchor_paragraph, anchor_context = p_anchor_context
    where id = image_id and user_id = auth.uid() and note_id = p_note_id;
  return image_id;
end $$;

revoke all on function public.list_inline_note_image_files(text),
  public.add_original_inline_note_image(text,text,text,text,integer,text) from public, anon, authenticated;
grant execute on function public.list_inline_note_image_files(text),
  public.add_original_inline_note_image(text,text,text,text,integer,text) to authenticated;
