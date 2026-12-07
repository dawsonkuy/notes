-- Native photo positioning retains original bytes and makes prior photos block-aligned.
alter table public.note_images add column alignment text not null default 'center'
  constraint note_images_alignment_check check (alignment in ('left', 'center', 'right'));

create function public.list_inline_note_image_layouts(p_note_id text)
returns table(id uuid, filename text, media_type text, scale integer,
  anchor_paragraph integer, anchor_context text, alignment text)
language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := public.note_images_check_note(p_note_id, false);
begin
  return query select i.id, i.filename, i.media_type, i.scale, i.anchor_paragraph, i.anchor_context, i.alignment
    from public.note_images i where i.user_id = owner_id and i.note_id = p_note_id
    order by i.created_at, i.id;
end $$;

create function public.move_inline_note_image(p_note_id text, p_image_id uuid, p_anchor_paragraph integer,
  p_anchor_context text, p_alignment text)
returns void language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := public.note_images_check_note(p_note_id, true);
begin
  if p_anchor_paragraph is null or p_anchor_paragraph not between 0 and 300000
     or p_anchor_context is null or char_length(p_anchor_context) > 160
     or p_alignment is null or p_alignment not in ('left', 'center', 'right') then
    raise exception 'Invalid note image placement.';
  end if;
  update public.note_images
    set anchor_paragraph = p_anchor_paragraph, anchor_context = p_anchor_context, alignment = p_alignment
    where id = p_image_id and user_id = owner_id and note_id = p_note_id;
  if not found then raise exception 'Image is no longer available.'; end if;
end $$;

revoke all on function public.list_inline_note_image_layouts(text),
  public.move_inline_note_image(text,uuid,integer,text,text) from public, anon, authenticated;
grant execute on function public.list_inline_note_image_layouts(text),
  public.move_inline_note_image(text,uuid,integer,text,text) to authenticated;
