import type { SectionCollection } from '../../ui/media';
import type { RecommendationKind } from '../forYou/queries';
import type { LibraryKind } from './queries';

/** A row of Home or of a library's Recommended view whose full list a screen of its own shows. */
export interface SectionTarget {
  id: string;
  title: string;
  /** Set for a row of a library; Home's rows have none. */
  library?: {
    id: string;
    /** The kind to cut out of a mixed library; absent when the library holds only one kind. */
    type?: LibraryKind;
  };
}

/** The same for a row of the For You page. */
export interface RecommendationTarget {
  kind: RecommendationKind;
  /** Which row of the kind it is (a genre, a cluster); absent for a kind with one row. */
  key?: string;
  title: string;
}

/** What "Explore all" opens. */
export type ExploreTarget = SectionTarget | RecommendationTarget;

/** A collection whose page a screen of its own shows. */
export interface CollectionTarget {
  /** The library it is read from; absent for a personal collection that a row opened. */
  libraryId?: string;
  collectionId: string;
  title: string;
  /** The kind to cut out of a mixed library's collection; absent for other libraries. */
  type?: LibraryKind;
}

/** What a card of a row of collections opens; `type` as in the target. */
export const collectionTarget = (
  { id, title, library_id }: SectionCollection,
  type?: LibraryKind,
): CollectionTarget => ({ libraryId: library_id, collectionId: id, title, type });
