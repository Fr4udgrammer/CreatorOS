package commands

import laravel "go.laravel.com"

var All = []laravel.Command{
	&BootstrapAdmin{},
	&CreateAPIKey{},
	&ReapJobs{},
}
