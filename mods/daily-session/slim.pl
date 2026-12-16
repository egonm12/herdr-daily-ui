#!/usr/bin/perl
# Prints a pi transcript with only what the Session panel reads, so long
# sessions (often several MB of tool output) stay small: tool results lose
# their content, tool calls keep path, command and title, texts are capped.
use strict;
use warnings;
use JSON::PP;

my $json = JSON::PP->new->utf8->canonical;
my $cap = sub { my ($s, $n) = @_; return defined $s && length($s) > $n ? substr($s, 0, $n) : $s; };

open(my $in, '<', $ARGV[0]) or die "cannot read $ARGV[0]\n";
while (my $line = <$in>) {
  my $e = eval { $json->decode($line) } or next;
  if (($e->{type} // '') eq 'message' && ref $e->{message} eq 'HASH') {
    my $m = $e->{message};
    if (($m->{role} // '') !~ /^(user|assistant|toolResult)$/) {
      $e->{message} = { role => $m->{role} };
      print $json->encode($e), "\n";
      next;
    }
    if (($m->{role} // '') eq 'toolResult') {
      my $text = '';
      if (ref $m->{content} eq 'ARRAY') {
        $text = join "\n", map { $_->{text} // '' } grep { ($_->{type} // '') eq 'text' } @{ $m->{content} };
      }
      $m->{content} = [{ type => 'text', text => $cap->($text, 300) }];
    } elsif (ref $m->{content} eq 'ARRAY') {
      my @kept;
      for my $b (@{ $m->{content} }) {
        my $t = $b->{type} // '';
        if ($t eq 'text') { push @kept, { type => 'text', text => $cap->($b->{text}, 4000) }; }
        elsif ($t eq 'toolCall') {
          my $a = $b->{arguments} // {};
          my %args;
          for my $k (qw(path file_path filePath title)) { $args{$k} = $a->{$k} if defined $a->{$k}; }
          $args{command} = $cap->($a->{command}, 600) if defined $a->{command};
          push @kept, { type => 'toolCall', name => $b->{name}, arguments => \%args };
        }
      }
      $m->{content} = \@kept;
    } elsif (defined $m->{content} && !ref $m->{content}) {
      $m->{content} = $cap->($m->{content}, 4000);
    }
  } elsif (($e->{type} // '') eq 'compaction') {
    $e->{summary} = $cap->($e->{summary}, 2000);
  } elsif (($e->{type} // '') ne 'session' && ($e->{type} // '') ne 'session_info') {
    # Other entries only matter as links in the parentId chain.
    $e = { type => $e->{type}, id => $e->{id}, parentId => $e->{parentId}, timestamp => $e->{timestamp} };
  }
  print $json->encode($e), "\n";
}
