import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { User } from './User';

/**
 * Retry queue for imports that could not be read — issue #20.
 *
 * When a URL scrape, pasted-text extraction, or image extraction fails, the
 * failure lands here with a clear error message so the user can retry it
 * later instead of losing the attempt.
 */
@Entity('failed_imports')
export class FailedImport {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column('uuid', { name: 'user_id' })
  userId!: string;

  @Column('varchar', { name: 'sourceType' })
  sourceType!: 'url' | 'text' | 'image';

  /**
   * The URL or (truncated) pasted text the import was attempted with.
   * Null for image imports (binary payloads are not persisted).
   */
  @Column('text', { name: 'sourceRef', nullable: true })
  sourceRef?: string | null;

  @Column('text', { name: 'errorMessage' })
  errorMessage!: string;

  @Column('int', { name: 'retryCount', default: 0 })
  retryCount!: number;

  @CreateDateColumn({ name: 'createdAt' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updatedAt' })
  updatedAt!: Date;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: User;
}