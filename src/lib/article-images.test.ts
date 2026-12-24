import { describe, expect, it } from 'vitest';
import {
  articleImageFileName,
  articleImagePriority,
  isArticleImage,
  isArticleImageReferenced,
} from './article-images';

describe('article artwork filtering', () => {
  it.each([
    'File:OOjs_UI_icon_edit-ltr.svg',
    'Nuvola_apps_important.svg',
    'Crystal_Clear_app_kedit.svg',
    'Ambox_important.svg',
    'Blue_pencil.svg',
    'Red_question_mark.svg',
    'Question_book-new.svg',
    'Disambig_gray.svg',
    'Stub_icon.svg',
    'Medal-Blank.svg',
    'Blank_medal.png',
    'Symbol_support_vote.svg',
    'Recording.ogg',
    'Film.webm',
    'Paper.pdf',
    'Slides.djvu',
    'Notes.txt',
  ])('rejects non-artwork %s', (name) => {
    expect(isArticleImage(name)).toBe(false);
  });

  it.each([
    'File:Village_church.jpg',
    'Brain_diagram.svg',
    'Flag_of_Canada.svg',
    'Europe_location_map.png',
    'Crystal_Palace.jpg',
    'Olympic_gold_medal.png',
    'Question_mark_butterfly.jpg',
    'Landscape.tif',
  ])('keeps genuine illustrations %s', (name) => {
    expect(isArticleImage(name)).toBe(true);
  });

  it('checks the original SVG filename rather than its rasterized thumbnail name', () => {
    const url =
      'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/OOjs_UI_icon_edit-ltr.svg/1000px-OOjs_UI_icon_edit-ltr.svg.png';
    expect(articleImageFileName(url)).toBe('OOjs UI icon edit-ltr.svg');
    expect(isArticleImage(url)).toBe(false);
    expect(articleImageFileName('File:Caf%C3%A9.jpg')).toBe('Café.jpg');
    expect(isArticleImage('File:Invalid%ZZ.jpg')).toBe(false);
  });

  it('ranks photos/diagrams ahead of maps, then flags', () => {
    expect(articleImagePriority('Bird.jpg')).toBeLessThan(
      articleImagePriority('Bird_range_map.png'),
    );
    expect(articleImagePriority('Bird_range_map.png')).toBeLessThan(
      articleImagePriority('Flag_of_Canada.svg'),
    );
  });

  it('requires an article-source reference, excluding transcluded stub art and comments', () => {
    expect(
      isArticleImageReferenced(
        'File:Delphi Platon statue 1.jpg',
        'A biography. {{Educationist-stub}}',
      ),
    ).toBe(false);
    expect(
      isArticleImageReferenced('File:Old portrait.jpg', '<!-- [[File:Old portrait.jpg]] -->'),
    ).toBe(false);
    expect(
      isArticleImageReferenced(
        'File:Actual portrait.jpg',
        '{{Infobox person|image=Actual_portrait.jpg}}',
      ),
    ).toBe(true);
    expect(
      isArticleImageReferenced('File:Local map.svg', '[[File:Local_map.svg|thumb|Location]]'),
    ).toBe(true);
  });
});

it('withholds the listed pictures, as a file name or a thumbnail address', () => {
  expect(isArticleImage('File:Virgin_Killer.jpg')).toBe(false);
  expect(
    isArticleImage(
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d0/Bundu_girls_whitened.jpg/330px-Bundu_girls_whitened.jpg?utm_source=x',
    ),
  ).toBe(false);
});
