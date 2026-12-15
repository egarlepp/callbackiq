ALTER TABLE `roles` ADD `cv_doc_id` text REFERENCES source_documents(id) ON DELETE set null;
